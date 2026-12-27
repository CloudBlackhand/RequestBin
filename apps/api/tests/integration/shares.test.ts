import type { WorkspaceRole } from '@requestbin/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { hashPassword } from '../../src/lib/password';
import { createTestApp, type TestContext } from './helpers';

const PASSWORD = 'correct horse battery staple';

let ctx: TestContext;

async function start() {
  ctx = await createTestApp({ AUTH_MODE: 'optional', RATE_LIMIT_ENABLED: 'false' });
}
afterEach(() => ctx.app.close());

const call = (
  method: 'GET' | 'POST' | 'PATCH' | 'DELETE',
  url: string,
  token?: string,
  payload?: object,
) =>
  ctx.app.inject({
    method,
    url,
    payload,
    headers: token ? { authorization: `Bearer ${token}` } : {},
  });

async function founder() {
  const res = await call('POST', '/api/v1/auth/register', undefined, {
    email: 'founder@example.com',
    name: 'Founder',
    password: PASSWORD,
  });
  const { token, user } = res.json();
  const list = await call('GET', '/api/v1/workspaces', token);
  return { token, id: user.id as string, workspaceId: list.json().items[0].id as string };
}

async function addUser(name: string) {
  const email = `${name}@example.com`;
  await ctx.teamStore.createUser({
    id: `usr_${name}`,
    email,
    name,
    passwordHash: await hashPassword(PASSWORD, 10),
    createdAt: ctx.clock.now,
  });
  const res = await call('POST', '/api/v1/auth/login', undefined, { email, password: PASSWORD });
  return { token: res.json().token as string, id: `usr_${name}` };
}

async function join(
  ownerToken: string,
  workspaceId: string,
  person: { token: string },
  role: WorkspaceRole,
) {
  const invite = await call('POST', `/api/v1/workspaces/${workspaceId}/invites`, ownerToken, {
    role,
  });
  await call('POST', '/api/v1/invites/accept', person.token, { token: invite.json().token });
}

async function workspaceBin(token: string, workspaceId: string) {
  const res = await call('POST', '/api/v1/bins', token, { workspaceId });
  expect(res.statusCode).toBe(201);
  return res.json().id as string;
}

describe('share links', () => {
  it('reads a workspace bin without any account, and only reads', async () => {
    await start();
    const f = await founder();
    const binId = await workspaceBin(f.token, f.workspaceId);
    await ctx.app.inject({ method: 'POST', url: `/b/${binId}/hook`, payload: 'body text' });

    const created = await call('POST', `/api/v1/bins/${binId}/shares`, f.token, {});
    expect(created.statusCode).toBe(201);
    const { token: shareToken, shareUrl } = created.json();
    expect(shareToken).toMatch(/^rbsh_/);
    expect(shareUrl).toContain('/share#token=');

    // Metadata, list and detail — no credentials of any kind.
    const meta = await call('GET', '/api/v1/share', shareToken);
    expect(meta.statusCode).toBe(200);
    expect(meta.json().bin.id).toBe(binId);
    expect(meta.json().bin.requestCount).toBe(1);
    expect(meta.json().bin.captureUrl ?? null).toBeNull();

    const list = await call('GET', '/api/v1/share/requests', shareToken);
    expect(list.statusCode).toBe(200);
    expect(list.json().items).toHaveLength(1);

    const detail = await call(
      'GET',
      `/api/v1/share/requests/${list.json().items[0].id}`,
      shareToken,
    );
    expect(detail.statusCode).toBe(200);
    expect(detail.json().path).toContain('/hook');

    // Nothing write-like exists on the share routes.
    expect((await call('DELETE', '/api/v1/share', shareToken)).statusCode).toBe(404);
    expect((await call('POST', '/api/v1/share/requests', shareToken)).statusCode).toBe(404);
  });

  it('always redacts credentials, even when asked not to', async () => {
    await start();
    const f = await founder();
    const binId = await workspaceBin(f.token, f.workspaceId);
    await ctx.app.inject({
      method: 'POST',
      url: `/b/${binId}/`,
      headers: { authorization: 'Bearer topsecretvalue' },
      payload: '',
    });
    const created = await call('POST', `/api/v1/bins/${binId}/shares`, f.token, {});
    const shareToken = created.json().token;
    const list = await call('GET', '/api/v1/share/requests', shareToken);
    const detail = await call(
      'GET',
      `/api/v1/share/requests/${list.json().items[0].id}?redact=false`,
      shareToken,
    );
    expect(JSON.stringify(detail.json())).not.toContain('topsecretvalue');
  });

  it('dies when revoked, when expired, and with the bin — all with the same 404 or the bin 410', async () => {
    await start();
    const f = await founder();
    const binId = await workspaceBin(f.token, f.workspaceId);
    const created = await call('POST', `/api/v1/bins/${binId}/shares`, f.token, {
      ttlSeconds: 3600,
    });
    const { token: shareToken, id: shareId } = created.json();

    // A revoked share answers exactly like one that never existed.
    await call('DELETE', `/api/v1/bins/${binId}/shares/${shareId}`, f.token);
    expect((await call('GET', '/api/v1/share', shareToken)).statusCode).toBe(404);
    expect((await call('GET', '/api/v1/share', 'rbsh_neverexisted')).statusCode).toBe(404);
    // And a missing or malformed credential is indistinguishable from an unknown one.
    expect((await call('GET', '/api/v1/share')).statusCode).toBe(404);
    expect((await call('GET', '/api/v1/share', 'mgt_notashare')).statusCode).toBe(404);

    // So does an expired one.
    const second = await call('POST', `/api/v1/bins/${binId}/shares`, f.token, {
      ttlSeconds: 3600,
    });
    ctx.clock.now = new Date(ctx.clock.now.getTime() + 3601 * 1000);
    expect((await call('GET', '/api/v1/share', second.json().token)).statusCode).toBe(404);

    // And a deleted bin is a 410, the same the owner sees.
    const third = await call('POST', `/api/v1/bins/${binId}/shares`, f.token, { ttlSeconds: 7200 });
    await call('DELETE', `/api/v1/bins/${binId}`, f.token);
    expect((await call('GET', '/api/v1/share', third.json().token)).statusCode).toBe(410);
  });

  it('lists shares without their tokens and caps the ttl', async () => {
    await start();
    const f = await founder();
    const binId = await workspaceBin(f.token, f.workspaceId);
    const created = await call('POST', `/api/v1/bins/${binId}/shares`, f.token, {});
    const list = await call('GET', `/api/v1/bins/${binId}/shares`, f.token);
    expect(list.statusCode).toBe(200);
    const [item] = list.json().items;
    expect(item.id).toBe(created.json().id);
    expect(item.revokedAt).toBeNull();
    expect(JSON.stringify(list.json())).not.toContain(created.json().token);
    expect(item.shareUrl).not.toContain('token=');

    // The ttl cannot pass thirty days.
    const tooLong = await call('POST', `/api/v1/bins/${binId}/shares`, f.token, {
      ttlSeconds: 31 * 86400,
    });
    expect(tooLong.statusCode).toBe(400);
    // And the default is seven days.
    expect(new Date(created.json().expiresAt).getTime() - ctx.clock.now.getTime()).toBe(
      7 * 86400 * 1000,
    );
  });

  it('is a write-level decision: viewers cannot create or revoke, members can', async () => {
    await start();
    const f = await founder();
    const member = await addUser('member');
    const viewer = await addUser('viewer');
    await join(f.token, f.workspaceId, member, 'member');
    await join(f.token, f.workspaceId, viewer, 'viewer');
    const binId = await workspaceBin(f.token, f.workspaceId);

    expect((await call('POST', `/api/v1/bins/${binId}/shares`, viewer.token, {})).statusCode).toBe(
      403,
    );
    expect((await call('GET', `/api/v1/bins/${binId}/shares`, viewer.token)).statusCode).toBe(403);
    const created = await call('POST', `/api/v1/bins/${binId}/shares`, member.token, {});
    expect(created.statusCode).toBe(201);
    expect(
      (await call('DELETE', `/api/v1/bins/${binId}/shares/${created.json().id}`, member.token))
        .statusCode,
    ).toBe(204);
  });

  it('works for anonymous bins through the management token, so the token need not be shared', async () => {
    await start();
    const anon = await call('POST', '/api/v1/bins', undefined, {});
    const { id: binId, managementToken } = anon.json();
    await ctx.app.inject({ method: 'POST', url: `/b/${binId}/x`, payload: 'hi' });
    const created = await call('POST', `/api/v1/bins/${binId}/shares`, managementToken, {});
    expect(created.statusCode).toBe(201);
    const shareToken = created.json().token;
    const meta = await call('GET', '/api/v1/share', shareToken);
    expect(meta.statusCode).toBe(200);
    expect(meta.json().bin.id).toBe(binId);
  });

  it('writes audit entries in workspace bins, with the actor', async () => {
    await start();
    const f = await founder();
    const binId = await workspaceBin(f.token, f.workspaceId);
    const created = await call('POST', `/api/v1/bins/${binId}/shares`, f.token, {});
    await call('DELETE', `/api/v1/bins/${binId}/shares/${created.json().id}`, f.token);
    const audit = (await call('GET', `/api/v1/workspaces/${f.workspaceId}/audit`, f.token)).json()
      .items as { action: string; actorLabel: string }[];
    const createdEntry = audit.find((e) => e.action === 'share-created');
    const revokedEntry = audit.find((e) => e.action === 'share-revoked');
    expect(createdEntry?.actorLabel).toBe('founder@example.com');
    expect(revokedEntry?.actorLabel).toBe('founder@example.com');
    // The token itself never lands in the log.
    expect(JSON.stringify(audit)).not.toContain(created.json().token);
  });
});
