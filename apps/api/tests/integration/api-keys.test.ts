import type { CreateBinResponse } from '@requestbin/shared';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { hashPassword } from '../../src/lib/password';
import { createTestApp, type TestContext } from './helpers';

const PASSWORD = 'correct horse battery staple';

/**
 * The lifecycle of an API key: who may create and revoke one, what it opens, what it never opens,
 * and what expiry, revocation and deleting things do to it. The bin-route matrix in
 * bin-access.test.ts covers every bin route against both key roles.
 */
let ctx: TestContext;
let tokens: Record<'owner' | 'admin' | 'member' | 'viewer' | 'stranger', string>;

const call = (method: string, url: string, token?: string, payload?: object) =>
  ctx.app.inject({
    method: method as 'GET',
    url,
    payload,
    headers: token ? { authorization: `Bearer ${token}` } : {},
  });

async function addUser(name: string) {
  await ctx.teamStore.createUser({
    id: `usr_${name}`,
    email: `${name}@example.com`,
    name,
    passwordHash: await hashPassword(PASSWORD, 10),
    createdAt: ctx.clock.now,
  });
  const res = await call('POST', '/api/v1/auth/login', undefined, {
    email: `${name}@example.com`,
    password: PASSWORD,
  });
  return res.json().token as string;
}

async function fixture() {
  const first = await call('POST', '/api/v1/auth/register', undefined, {
    email: 'owner@example.com',
    name: 'Owner',
    password: PASSWORD,
  });
  tokens.owner = first.json().token;
  for (const name of ['admin', 'member', 'viewer', 'stranger'] as const) {
    tokens[name] = await addUser(name);
  }
  const created = await call('POST', '/api/v1/workspaces', tokens.owner, { name: 'Team' });
  const workspaceId = created.json().id as string;
  for (const role of ['admin', 'member', 'viewer'] as const) {
    const inv = await call('POST', `/api/v1/workspaces/${workspaceId}/invites`, tokens.owner, {
      role,
    });
    await call('POST', '/api/v1/invites/accept', tokens[role], { token: inv.json().token });
  }
  return { workspaceId };
}

const makeKey = (workspaceId: string, token: string, payload: object = {}) =>
  call('POST', `/api/v1/workspaces/${workspaceId}/keys`, token, {
    name: 'ci key',
    role: 'member',
    ...payload,
  });

beforeEach(async () => {
  ctx = await createTestApp({ AUTH_MODE: 'optional', RATE_LIMIT_ENABLED: 'false' });
  tokens = {} as never;
});
afterEach(() => ctx.app.close());

describe('creating API keys', () => {
  it('creates a key once, shows the secret once, and never again', async () => {
    const { workspaceId } = await fixture();
    const res = await makeKey(workspaceId, tokens.admin);
    expect(res.statusCode).toBe(201);
    const key = res.json();
    expect(key).toMatchObject({
      name: 'ci key',
      role: 'member',
      createdBy: 'usr_admin',
      expiresAt: null,
      revokedAt: null,
    });
    expect(key.token).toMatch(/^rbk_/);
    const list = await call('GET', `/api/v1/workspaces/${workspaceId}/keys`, tokens.admin);
    expect(list.json().items).toHaveLength(1);
    expect(list.json().items[0].id).toBe(key.id);
    expect(JSON.stringify(list.json())).not.toContain(key.token);
    expect(JSON.stringify(list.json())).not.toMatch(/tokenHash|"token"/);
  });

  it('is for admins and owners only', async () => {
    const { workspaceId } = await fixture();
    for (const [who, want] of [
      ['member', 403],
      ['viewer', 403],
      ['stranger', 404],
    ] as const) {
      expect((await makeKey(workspaceId, tokens[who])).statusCode, who).toBe(want);
    }
    expect((await makeKey(workspaceId, undefined as never)).statusCode).toBe(401);
  });

  it('never carries more than the member role, whatever is asked', async () => {
    const { workspaceId } = await fixture();
    for (const role of ['admin', 'owner']) {
      const res = await makeKey(workspaceId, tokens.owner, { role });
      expect(res.statusCode, role).toBe(400);
    }
    const keys = await call('GET', `/api/v1/workspaces/${workspaceId}/keys`, tokens.owner);
    expect(keys.json().items).toHaveLength(0);
  });

  it('accepts a ttl and caps it', async () => {
    const { workspaceId } = await fixture();
    const withTtl = await makeKey(workspaceId, tokens.owner, { ttlSeconds: 3600 });
    expect(withTtl.statusCode).toBe(201);
    expect(withTtl.json().expiresAt).not.toBeNull();
    const tooLong = await makeKey(workspaceId, tokens.owner, { ttlSeconds: 366 * 86_400 });
    expect(tooLong.statusCode).toBe(400);
  });
});

describe('what a key opens', () => {
  it('lists the bins of its own workspace, but not of another', async () => {
    const { workspaceId } = await fixture();
    const bin = (
      await call('POST', '/api/v1/bins', tokens.member, { workspaceId })
    ).json<CreateBinResponse>();
    const key = (await makeKey(workspaceId, tokens.owner, { role: 'viewer' })).json();

    const list = await call('GET', `/api/v1/workspaces/${workspaceId}/bins`, key.token);
    expect(list.statusCode).toBe(200);
    expect(list.json().items.map((b: { id: string }) => b.id)).toEqual([bin.id]);

    const other = await call('POST', '/api/v1/workspaces', tokens.stranger, { name: 'Elsewhere' });
    const res = await call('GET', `/api/v1/workspaces/${other.json().id}/bins`, key.token);
    expect(res.statusCode).toBe(404);
  });

  it('cannot manage anything: members, invites, keys and settings stay session-only', async () => {
    const { workspaceId } = await fixture();
    const key = (await makeKey(workspaceId, tokens.owner)).json().token as string;
    const urls = [
      `/api/v1/workspaces/${workspaceId}`,
      `/api/v1/workspaces/${workspaceId}/members`,
      `/api/v1/workspaces/${workspaceId}/invites`,
      `/api/v1/workspaces/${workspaceId}/keys`,
    ];
    for (const url of urls) {
      const res = await call('GET', url, key);
      expect(res.statusCode, url).toBe(401);
    }
    const mint = await call('POST', `/api/v1/workspaces/${workspaceId}/keys`, key, {
      name: 'self-spawned',
      role: 'member',
    });
    expect(mint.statusCode).toBe(401);
  });

  it('keeps working when its creator leaves, and dies with its workspace', async () => {
    const { workspaceId } = await fixture();
    const made = await makeKey(workspaceId, tokens.admin);
    const key = made.json();
    const bin = (
      await call('POST', '/api/v1/bins', tokens.member, { workspaceId })
    ).json<CreateBinResponse>();

    // Leaving the workspace changes nothing: the key belongs to the workspace, not to them.
    await call('DELETE', `/api/v1/workspaces/${workspaceId}/members/usr_admin`, tokens.owner);
    expect((await call('GET', `/api/v1/bins/${bin.id}`, key.token)).statusCode).toBe(200);
    // When the account itself is removed, the key lives on and only its origin is forgotten.
    await ctx.teamStore.deleteUser('usr_admin');
    const list = await call('GET', `/api/v1/workspaces/${workspaceId}/keys`, tokens.owner);
    expect(list.json().items[0].createdBy).toBeNull();
    expect((await call('GET', `/api/v1/bins/${bin.id}`, key.token)).statusCode).toBe(200);

    await call('DELETE', `/api/v1/workspaces/${workspaceId}`, tokens.owner);
    expect((await call('GET', `/api/v1/bins/${bin.id}`, key.token)).statusCode).toBe(401);
  });
});

describe('revoking and expiring', () => {
  it('revokes at once, is idempotent and stays in the list for the record', async () => {
    const { workspaceId } = await fixture();
    const made = await makeKey(workspaceId, tokens.owner);
    const key = made.json();
    const bin = (
      await call('POST', '/api/v1/bins', tokens.member, { workspaceId })
    ).json<CreateBinResponse>();
    expect((await call('GET', `/api/v1/bins/${bin.id}`, key.token)).statusCode).toBe(200);

    expect(
      (await call('DELETE', `/api/v1/workspaces/${workspaceId}/keys/${key.id}`, tokens.owner))
        .statusCode,
    ).toBe(204);
    expect((await call('GET', `/api/v1/bins/${bin.id}`, key.token)).statusCode).toBe(401);
    // Again: already revoked reads as not found, and only admins may revoke.
    expect(
      (await call('DELETE', `/api/v1/workspaces/${workspaceId}/keys/${key.id}`, tokens.owner))
        .statusCode,
    ).toBe(404);
    expect(
      (await call('DELETE', `/api/v1/workspaces/${workspaceId}/keys/${key.id}`, tokens.member))
        .statusCode,
    ).toBe(403);

    const list = await call('GET', `/api/v1/workspaces/${workspaceId}/keys`, tokens.owner);
    expect(list.json().items).toHaveLength(1);
    expect(list.json().items[0].revokedAt).not.toBeNull();
  });

  it('stops working the moment it expires', async () => {
    const { workspaceId } = await fixture();
    const key = (await makeKey(workspaceId, tokens.owner, { ttlSeconds: 60 })).json();
    const bin = (
      await call('POST', '/api/v1/bins', tokens.member, { workspaceId })
    ).json<CreateBinResponse>();
    expect((await call('GET', `/api/v1/bins/${bin.id}`, key.token)).statusCode).toBe(200);
    const created = ctx.clock.now;
    ctx.clock.now = new Date(created.getTime() + 61_000);
    expect((await call('GET', `/api/v1/bins/${bin.id}`, key.token)).statusCode).toBe(401);
    ctx.clock.now = created;
  });
});
