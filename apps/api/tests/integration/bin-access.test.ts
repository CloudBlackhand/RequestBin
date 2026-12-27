import type { CreateBinResponse, WorkspaceRole } from '@requestbin/shared';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../../src/app';
import { hashPassword } from '../../src/lib/password';
import { createBin, createTestApp, testConfig, type TestContext } from './helpers';
import { openStream } from './sse-client';

const PASSWORD = 'correct horse battery staple';

type Need = 'read' | 'write';

/**
 * Every bin route and what it asks of the caller. A route missing here fails the first test, so
 * nobody can add one without deciding whether a viewer may use it.
 */
const RULES: Record<string, { need: Need; url: string; body?: object; stream?: boolean }> = {
  'GET /api/v1/bins/:binId': { need: 'read', url: '' },
  'DELETE /api/v1/bins/:binId': { need: 'write', url: '' },
  'PUT /api/v1/bins/:binId/response': { need: 'write', url: '/response', body: { status: 201 } },
  'DELETE /api/v1/bins/:binId/response': { need: 'write', url: '/response' },
  'GET /api/v1/bins/:binId/requests': { need: 'read', url: '/requests' },
  'DELETE /api/v1/bins/:binId/requests': { need: 'write', url: '/requests' },
  'GET /api/v1/bins/:binId/requests/:requestId': { need: 'read', url: '/requests/req_x' },
  'GET /api/v1/bins/:binId/search': { need: 'read', url: '/search?q=x' },
  'GET /api/v1/bins/:binId/events': { need: 'read', url: '/events', stream: true },
  'POST /api/v1/bins/:binId/shares': { need: 'write', url: '/shares', body: {} },
  'GET /api/v1/bins/:binId/shares': { need: 'write', url: '/shares' },
  'DELETE /api/v1/bins/:binId/shares/:shareId': { need: 'write', url: '/shares/shr_x' },
};

const ROLES: WorkspaceRole[] = ['owner', 'admin', 'member', 'viewer'];
const MEMBER_RANK = (r: WorkspaceRole) => ROLES.indexOf(r);

let ctx: TestContext;
let tokens: Record<WorkspaceRole | 'stranger' | 'outsider', string>;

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

/** A workspace with one person per role, and a bin in it. */
async function fixture(ttlSeconds?: number) {
  const created = await call('POST', '/api/v1/workspaces', tokens.owner, { name: 'Team' });
  const workspaceId = created.json().id as string;
  for (const role of ['admin', 'member', 'viewer'] as const) {
    const inv = await call('POST', `/api/v1/workspaces/${workspaceId}/invites`, tokens.owner, {
      role,
    });
    await call('POST', '/api/v1/invites/accept', tokens[role], { token: inv.json().token });
  }
  const bin = await call('POST', '/api/v1/bins', tokens.owner, { workspaceId, ttlSeconds });
  expect(bin.statusCode).toBe(201);
  return { workspaceId, bin: bin.json<CreateBinResponse>() };
}

async function start(overrides: Record<string, string> = {}) {
  ctx = await createTestApp({ AUTH_MODE: 'optional', RATE_LIMIT_ENABLED: 'false', ...overrides });
  const first = await call('POST', '/api/v1/auth/register', undefined, {
    email: 'owner@example.com',
    name: 'Owner',
    password: PASSWORD,
  });
  tokens = {
    owner: first.json().token,
    admin: await addUser('admin'),
    member: await addUser('member'),
    viewer: await addUser('viewer'),
    stranger: await addUser('stranger'),
    outsider: await addUser('outsider'),
  };
  await call('POST', '/api/v1/workspaces', tokens.outsider, { name: 'Elsewhere' });
}

beforeEach(() => start());
afterEach(() => ctx.app.close());

describe('who may create a bin', () => {
  it('lets a member create one in a workspace, with no management token', async () => {
    const { workspaceId } = await fixture();
    const res = await call('POST', '/api/v1/bins', tokens.member, { workspaceId, name: 'Hooks' });
    expect(res.statusCode).toBe(201);
    const body = res.json<CreateBinResponse>();
    expect(body).toMatchObject({ workspaceId, managementToken: null, name: 'Hooks' });
    expect(body.dashboardUrl).toBe(`http://web.test/dashboard/${body.id}`);
    const record = await ctx.store.getBin(body.id);
    expect(record).toMatchObject({
      workspaceId,
      createdBy: 'usr_member',
      managementTokenHash: null,
    });
  });

  it('refuses a viewer, a stranger and a caller who is not signed in', async () => {
    const { workspaceId } = await fixture();
    expect((await call('POST', '/api/v1/bins', tokens.viewer, { workspaceId })).statusCode).toBe(
      403,
    );
    const stranger = await call('POST', '/api/v1/bins', tokens.stranger, { workspaceId });
    expect(stranger.statusCode).toBe(404);
    expect(stranger.json().error.code).toBe('WORKSPACE_NOT_FOUND');
    expect((await call('POST', '/api/v1/bins', undefined, { workspaceId })).statusCode).toBe(401);
  });

  it('still makes an anonymous bin with a token when no workspace is asked for', async () => {
    const res = await call('POST', '/api/v1/bins', tokens.owner, {});
    expect(res.json()).toMatchObject({
      workspaceId: null,
      managementToken: expect.stringMatching(/^mgt_/),
    });
    expect((await call('POST', '/api/v1/bins', undefined, {})).statusCode).toBe(201);
  });

  it('refuses a workspace when accounts are off', async () => {
    const off = await createTestApp({ AUTH_MODE: 'off' });
    try {
      const res = await off.app.inject({
        method: 'POST',
        url: '/api/v1/bins',
        payload: { workspaceId: 'wsp_x' },
      });
      expect(res.statusCode).toBe(400);
    } finally {
      await off.app.close();
    }
  });

  it('keeps capture public for workspace bins', async () => {
    const { bin } = await fixture();
    const res = await call('POST', `/b/${bin.id}`, undefined, { hello: 'world' });
    expect(res.statusCode).toBe(200);
    const list = await call('GET', `/api/v1/bins/${bin.id}/requests`, tokens.viewer);
    expect(list.json().items).toHaveLength(1);
  });
});

describe('AUTH_MODE=required', () => {
  beforeEach(async () => {
    await ctx.app.close();
    await start({ AUTH_MODE: 'required' });
  });

  it('only lets signed-in callers create bins', async () => {
    const res = await call('POST', '/api/v1/bins', undefined, {});
    expect(res.statusCode).toBe(401);
    expect(res.json().error.code).toBe('UNAUTHORIZED');
  });

  it('uses the only workspace someone has, and asks which one when there are several', async () => {
    const one = await call('POST', '/api/v1/bins', tokens.owner, {});
    expect(one.statusCode).toBe(201);
    expect(one.json().workspaceId).toBeTruthy();
    await call('POST', '/api/v1/workspaces', tokens.owner, { name: 'Second' });
    const many = await call('POST', '/api/v1/bins', tokens.owner, {});
    expect(many.statusCode).toBe(400);
    expect(many.json().error.message).toMatch(/workspaceId/);
    const none = await call('POST', '/api/v1/bins', tokens.stranger, {});
    expect(none.statusCode).toBe(400);
  });

  it('keeps the capture URL public', async () => {
    const bin = (await call('POST', '/api/v1/bins', tokens.owner, {})).json<CreateBinResponse>();
    expect((await call('POST', `/b/${bin.id}`, undefined, { a: 1 })).statusCode).toBe(200);
  });
});

describe('bin routes', () => {
  it('has a rule for every bin route, and no rule for a route that is gone', async () => {
    const found: string[] = [];
    const app = await buildApp({
      config: testConfig({ AUTH_MODE: 'optional' }),
      onRoute: ({ method, url }) => {
        for (const m of [method].flat()) {
          if (url.startsWith('/api/v1/bins/:binId') && m !== 'HEAD' && m !== 'OPTIONS') {
            found.push(`${m} ${url}`);
          }
        }
      },
    });
    await app.close();
    expect(found.sort()).toEqual(Object.keys(RULES).sort());
  });

  for (const [key, rule] of Object.entries(RULES)) {
    const [method] = key.split(' ') as [string];
    const path = (binId: string) => `/api/v1/bins/${binId}${rule.url}`;

    describe(key, () => {
      it('turns away callers who are not in the workspace, as it does for an unknown bin', async () => {
        const { bin } = await fixture();
        const anonymous = (await createBin(ctx.app)).bin;
        const unknown = await call(method, path('bin_doesnotexist'), tokens.stranger, rule.body);
        expect(unknown.statusCode).toBe(401);
        const attempts: (string | undefined)[] = [
          undefined,
          'garbage',
          tokens.stranger,
          tokens.outsider,
          anonymous.managementToken,
        ];
        for (const token of attempts) {
          const res = await call(method, path(bin.id), token, rule.body);
          expect(res.statusCode, String(token?.slice(0, 8))).toBe(401);
          expect(res.json()).toEqual(unknown.json());
        }
      });

      it('does not open an anonymous bin to a signed-in user', async () => {
        const anonymous = (await createBin(ctx.app)).bin;
        for (const token of [tokens.owner, tokens.member]) {
          const res = await call(method, path(anonymous.id), token, rule.body);
          expect(res.statusCode).toBe(401);
        }
      });

      for (const role of ROLES) {
        const allowed = rule.need === 'read' || MEMBER_RANK(role) <= MEMBER_RANK('member');
        if (rule.stream && allowed) continue; // an open stream never ends; see the realtime test below
        it(`${allowed ? 'lets' : 'stops'} a ${role}`, async () => {
          const { bin } = await fixture();
          const res = await call(method, path(bin.id), tokens[role], rule.body);
          if (allowed) {
            expect([200, 201, 204, 404], `${role}: ${res.body}`).toContain(res.statusCode);
            if (res.statusCode === 404) {
              // The fixture ids point at nothing, so routes answer their own not-found shape.
              expect(['REQUEST_NOT_FOUND', 'SHARE_NOT_FOUND']).toContain(res.json().error.code);
            }
          } else {
            expect(res.statusCode).toBe(403);
            expect(res.json().error.code).toBe('FORBIDDEN');
            expect((await ctx.store.getBin(bin.id))?.deletedAt).toBeNull();
          }
        });
      }

      it('tells a member the bin is deleted or expired', async () => {
        const gone = await fixture();
        await ctx.store.markBinDeleted(gone.bin.id, ctx.clock.now);
        const d = await call(method, path(gone.bin.id), tokens.member, rule.body);
        expect([d.statusCode, d.json().error.code]).toEqual([410, 'BIN_DELETED']);

        const old = await fixture(60);
        const created = ctx.clock.now;
        ctx.clock.now = new Date(created.getTime() + 120_000);
        const e = await call(method, path(old.bin.id), tokens.member, rule.body);
        ctx.clock.now = created;
        expect([e.statusCode, e.json().error.code]).toEqual([410, 'BIN_EXPIRED']);
      });

      for (const keyRole of ['member', 'viewer'] as const) {
        const keyCanWrite = keyRole === 'member';
        const allowed = rule.need === 'read' || keyCanWrite;
        if (rule.stream && allowed) continue; // streams with a key are covered in the realtime test
        it(`${allowed ? 'lets' : 'stops'} a ${keyRole} API key, like a ${keyRole}`, async () => {
          const { workspaceId, bin } = await fixture();
          const made = await call('POST', `/api/v1/workspaces/${workspaceId}/keys`, tokens.owner, {
            name: 'ci',
            role: keyRole,
          });
          const res = await call(method, path(bin.id), made.json().token, rule.body);
          if (allowed) {
            expect([200, 201, 204, 404], `${keyRole} key: ${res.body}`).toContain(res.statusCode);
          } else {
            expect(res.statusCode).toBe(403);
            expect((await ctx.store.getBin(bin.id))?.deletedAt).toBeNull();
          }
        });
      }

      it('turns away keys of another workspace, revoked keys and keys on anonymous bins', async () => {
        const { workspaceId, bin } = await fixture();
        const mine = await call('POST', `/api/v1/workspaces/${workspaceId}/keys`, tokens.owner, {
          name: 'ci',
          role: 'member',
        });
        const key = mine.json().token as string;
        const elsewhere = (await call('GET', '/api/v1/workspaces', tokens.outsider)).json().items[0]
          .id as string;
        const foreign = await call(
          'POST',
          `/api/v1/workspaces/${elsewhere}/keys`,
          tokens.outsider,
          { name: 'other', role: 'member' },
        );
        const anonymous = (await createBin(ctx.app)).bin;

        const attempts: [string, string][] = [
          ['foreign key', foreign.json().token],
          ['garbage key', 'rbk_doesnotexist'],
        ];
        for (const [why, token] of attempts) {
          const res = await call(method, path(bin.id), token, rule.body);
          expect(res.statusCode, why).toBe(401);
        }
        // A key never opens an anonymous bin, not even with write access.
        expect((await call(method, path(anonymous.id), key, rule.body)).statusCode).toBe(401);
        // Once revoked, the same key is just a bad credential, on the very next call.
        if (!rule.stream) {
          const before = await call(method, path(bin.id), key, rule.body);
          expect([200, 201, 204, 403, 404]).toContain(before.statusCode);
        }
        await call(
          'DELETE',
          `/api/v1/workspaces/${workspaceId}/keys/${mine.json().id}`,
          tokens.owner,
        );
        expect((await call(method, path(bin.id), key, rule.body)).statusCode).toBe(401);
      });
    });
  }
});

describe('what a role change does to a bin', () => {
  it('takes access away from a removed member at once', async () => {
    const { workspaceId, bin } = await fixture();
    const url = `/api/v1/bins/${bin.id}`;
    expect((await call('GET', url, tokens.member)).statusCode).toBe(200);
    await call('DELETE', `/api/v1/workspaces/${workspaceId}/members/usr_member`, tokens.owner);
    expect((await call('GET', url, tokens.member)).statusCode).toBe(401);
  });

  it('follows a promotion and a demotion', async () => {
    const { workspaceId, bin } = await fixture();
    const url = `/api/v1/bins/${bin.id}/requests`;
    expect((await call('DELETE', url, tokens.viewer)).statusCode).toBe(403);
    await call('PATCH', `/api/v1/workspaces/${workspaceId}/members/usr_viewer`, tokens.owner, {
      role: 'member',
    });
    expect((await call('DELETE', url, tokens.viewer)).statusCode).toBe(204);
    await call('PATCH', `/api/v1/workspaces/${workspaceId}/members/usr_viewer`, tokens.owner, {
      role: 'viewer',
    });
    expect((await call('DELETE', url, tokens.viewer)).statusCode).toBe(403);
  });

  it('ends access when the session ends', async () => {
    const { bin } = await fixture();
    await call('POST', '/api/v1/auth/logout', tokens.member);
    expect((await call('GET', `/api/v1/bins/${bin.id}`, tokens.member)).statusCode).toBe(401);
  });
});

describe('workspace bins in a list', () => {
  it('shows live bins with their request counts, to any member', async () => {
    const { workspaceId, bin } = await fixture();
    const other = (await call('POST', '/api/v1/bins', tokens.member, { workspaceId })).json();
    await call('POST', `/b/${bin.id}`, undefined, { n: 1 });
    await call('DELETE', `/api/v1/bins/${other.id}`, tokens.member);

    const res = await call('GET', `/api/v1/workspaces/${workspaceId}/bins`, tokens.viewer);
    expect(res.statusCode).toBe(200);
    expect(res.json().items).toEqual([
      expect.objectContaining({ id: bin.id, requestCount: 1, createdBy: expect.any(String) }),
    ]);
    expect(JSON.stringify(res.json())).not.toMatch(/mgt_|token/i);
  });

  it('is empty for a new workspace and hidden from strangers', async () => {
    const mine = (await call('POST', '/api/v1/workspaces', tokens.owner, { name: 'Empty' })).json();
    const url = `/api/v1/workspaces/${mine.id}/bins`;
    expect((await call('GET', url, tokens.owner)).json().items).toEqual([]);
    expect((await call('GET', url, tokens.stranger)).statusCode).toBe(404);
  });
});

describe('deleting a workspace', () => {
  it('removes its bins and stops their capture URLs', async () => {
    const { workspaceId, bin } = await fixture();
    await call('POST', `/b/${bin.id}`, undefined, { n: 1 });
    const res = await call('DELETE', `/api/v1/workspaces/${workspaceId}`, tokens.owner);
    expect(res.statusCode).toBe(204);
    expect(await ctx.store.getBin(bin.id)).toBeNull();
    expect((await call('POST', `/b/${bin.id}`, undefined, { n: 2 })).statusCode).toBe(404);
    expect((await call('GET', `/api/v1/bins/${bin.id}`, tokens.owner)).statusCode).toBe(401);
  });
});

describe('live stream of a workspace bin', () => {
  it('opens for every role, refuses a stranger, and ends when the bin is deleted', async () => {
    const { bin } = await fixture();
    const baseUrl = await ctx.app.listen({ port: 0, host: '127.0.0.1' });

    const viewer = await openStream(baseUrl, bin.id, { authorization: `Bearer ${tokens.viewer}` });
    expect((await viewer.next()).event).toBe('ready');
    const member = await openStream(baseUrl, bin.id, { authorization: `Bearer ${tokens.member}` });
    expect((await member.next()).event).toBe('ready');

    await fetch(`${baseUrl}/b/${bin.id}`, { method: 'POST', body: 'live' });
    expect((await viewer.next()).event).toBe('request');

    const denied = await fetch(`${baseUrl}/api/v1/bins/${bin.id}/events`, {
      headers: { authorization: `Bearer ${tokens.stranger}` },
    });
    expect(denied.status).toBe(401);
    await denied.body?.cancel();

    await call('DELETE', `/api/v1/bins/${bin.id}`, tokens.member);
    expect((await viewer.next()).event).toBe('deleted');
    viewer.close();
    member.close();
  });

  it('opens for an API key, and closes for a revoked one on reconnect', async () => {
    const { workspaceId, bin } = await fixture();
    const made = await call('POST', `/api/v1/workspaces/${workspaceId}/keys`, tokens.owner, {
      name: 'ci',
      role: 'viewer',
    });
    const key = made.json();
    const baseUrl = await ctx.app.listen({ port: 0, host: '127.0.0.1' });

    const stream = await openStream(baseUrl, bin.id, { authorization: `Bearer ${key.token}` });
    expect((await stream.next()).event).toBe('ready');
    await fetch(`${baseUrl}/b/${bin.id}`, { method: 'POST', body: 'live' });
    expect((await stream.next()).event).toBe('request');
    stream.close();

    await call('DELETE', `/api/v1/workspaces/${workspaceId}/keys/${key.id}`, tokens.owner);
    const denied = await fetch(`${baseUrl}/api/v1/bins/${bin.id}/events`, {
      headers: { authorization: `Bearer ${key.token}` },
    });
    expect(denied.status).toBe(401);
    await denied.body?.cancel();
  });
});
