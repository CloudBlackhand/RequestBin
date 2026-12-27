import type { WorkspaceRole } from '@requestbin/shared';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../../src/app';
import { hashPassword } from '../../src/lib/password';
import { createTestApp, testConfig, type TestContext } from './helpers';

const PASSWORD = 'correct horse battery staple';

/**
 * Every workspace route and the least role that may use it. A route that is not listed here fails
 * the first test, so nobody can add one without deciding who may call it.
 */
interface Rule {
  min: WorkspaceRole;
  body?: object;
  /** Query string, for routes that need one to accept the call. */
  query?: string;
  /** The route's own ids, filled from the fixture. */
  ids?: (f: Fixture) => Record<string, string>;
}

interface Fixture {
  workspaceId: string;
  targetId: string;
  inviteId: string;
  keyId: string;
}

const RULES: Record<string, Rule> = {
  'GET /api/v1/workspaces/:workspaceId': { min: 'viewer' },
  'PATCH /api/v1/workspaces/:workspaceId': { min: 'admin', body: { name: 'Renamed' } },
  'DELETE /api/v1/workspaces/:workspaceId': { min: 'owner' },
  'GET /api/v1/workspaces/:workspaceId/bins': { min: 'viewer' },
  'GET /api/v1/workspaces/:workspaceId/audit': { min: 'admin' },
  'GET /api/v1/workspaces/:workspaceId/search': { min: 'viewer', query: 'q=x' },
  'GET /api/v1/workspaces/:workspaceId/members': { min: 'viewer' },
  'PATCH /api/v1/workspaces/:workspaceId/members/:userId': {
    min: 'admin',
    body: { role: 'member' },
    ids: (f) => ({ userId: f.targetId }),
  },
  'DELETE /api/v1/workspaces/:workspaceId/members/:userId': {
    min: 'admin',
    ids: (f) => ({ userId: f.targetId }),
  },
  'GET /api/v1/workspaces/:workspaceId/invites': { min: 'admin' },
  'POST /api/v1/workspaces/:workspaceId/invites': { min: 'admin', body: { role: 'viewer' } },
  'DELETE /api/v1/workspaces/:workspaceId/invites/:inviteId': {
    min: 'admin',
    ids: (f) => ({ inviteId: f.inviteId }),
  },
  'GET /api/v1/workspaces/:workspaceId/keys': { min: 'admin' },
  'POST /api/v1/workspaces/:workspaceId/keys': {
    min: 'admin',
    body: { name: 'ci', role: 'viewer' },
  },
  'DELETE /api/v1/workspaces/:workspaceId/keys/:keyId': {
    min: 'admin',
    ids: (f) => ({ keyId: f.keyId }),
  },
};

/** Routes under /api/v1/workspaces that are not tied to one workspace, so they have no role. */
const NOT_PER_WORKSPACE = new Set(['GET /api/v1/workspaces', 'POST /api/v1/workspaces']);

const ROLES: WorkspaceRole[] = ['owner', 'admin', 'member', 'viewer'];

let ctx: TestContext;
let tokens: Record<WorkspaceRole | 'stranger', string>;
let users: Record<string, string>;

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

async function newFixture(): Promise<Fixture> {
  const created = await call('POST', '/api/v1/workspaces', tokens.owner, { name: 'Fixture' });
  const workspaceId = created.json().id as string;
  const join = async (token: string, role: WorkspaceRole) => {
    const inv = await call('POST', `/api/v1/workspaces/${workspaceId}/invites`, tokens.owner, {
      role,
    });
    await call('POST', '/api/v1/invites/accept', token, { token: inv.json().token });
  };
  await join(tokens.admin, 'admin');
  await join(tokens.member, 'member');
  await join(tokens.viewer, 'viewer');
  await join(await targetToken(), 'member');
  const pending = await call('POST', `/api/v1/workspaces/${workspaceId}/invites`, tokens.owner, {
    role: 'viewer',
  });
  const key = await call('POST', `/api/v1/workspaces/${workspaceId}/keys`, tokens.owner, {
    name: 'fixture',
    role: 'viewer',
  });
  return {
    workspaceId,
    targetId: users.target!,
    inviteId: pending.json().id,
    keyId: key.json().id,
  };
}

let cachedTarget: string | undefined;
async function targetToken() {
  cachedTarget ??= await addUser('target');
  users.target = 'usr_target';
  return cachedTarget;
}

beforeEach(async () => {
  ctx = await createTestApp({ AUTH_MODE: 'optional', RATE_LIMIT_ENABLED: 'false' });
  cachedTarget = undefined;
  users = {};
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
  };
  await call('POST', '/api/v1/workspaces', tokens.stranger, { name: 'Elsewhere' });
});
afterEach(() => ctx.app.close());

const fill = (url: string, f: Fixture, rule: Rule) => {
  const ids: Record<string, string> = { workspaceId: f.workspaceId, ...rule.ids?.(f) };
  const filled = url.replace(/:(\w+)/g, (_m, key: string) => ids[key] ?? `:${key}`);
  return rule.query ? `${filled}?${rule.query}` : filled;
};

async function workspaceRoutes() {
  const found: string[] = [];
  const app = await buildApp({
    config: testConfig({ AUTH_MODE: 'optional' }),
    onRoute: ({ method, url }) => {
      for (const m of [method].flat()) {
        if (m !== 'HEAD' && m !== 'OPTIONS') found.push(`${m} ${url}`);
      }
    },
  });
  await app.close();
  return found.filter((r) => r.split(' ')[1]!.startsWith('/api/v1/workspaces'));
}

describe('workspace access', () => {
  it('has a rule for every workspace route, and no rule for a route that is gone', async () => {
    const routes = (await workspaceRoutes()).filter((r) => !NOT_PER_WORKSPACE.has(r));
    expect(routes.sort()).toEqual(Object.keys(RULES).sort());
  });

  for (const [key, rule] of Object.entries(RULES)) {
    const [method, url] = key.split(' ') as [string, string];

    describe(key, () => {
      it('needs a session', async () => {
        const f = await newFixture();
        const res = await call(method, fill(url, f, rule), undefined, rule.body);
        expect(res.statusCode).toBe(401);
      });

      it('is a 404 for strangers, the same as for a workspace that does not exist', async () => {
        const f = await newFixture();
        const real = await call(method, fill(url, f, rule), tokens.stranger, rule.body);
        const ghost = await call(
          method,
          fill(url, { ...f, workspaceId: 'wsp_doesnotexist' }, rule),
          tokens.stranger,
          rule.body,
        );
        expect(real.statusCode).toBe(404);
        expect(real.json()).toEqual(ghost.json());
        expect(real.json().error.code).toBe('WORKSPACE_NOT_FOUND');
        expect(await ctx.teamStore.getWorkspace(f.workspaceId)).not.toBeNull();
      });

      for (const role of ROLES) {
        const allowed = ROLES.indexOf(role) <= ROLES.indexOf(rule.min);
        it(`${allowed ? 'allows' : 'forbids'} a ${role}`, async () => {
          const f = await newFixture();
          const res = await call(method, fill(url, f, rule), tokens[role], rule.body);
          if (allowed) {
            expect([200, 201, 204], `${role}: ${res.body}`).toContain(res.statusCode);
          } else {
            expect(res.statusCode).toBe(403);
            expect(res.json().error.code).toBe('FORBIDDEN');
            expect(await ctx.teamStore.getWorkspace(f.workspaceId)).toMatchObject({
              name: 'Fixture',
            });
            expect(await ctx.teamStore.getRole(f.workspaceId, f.targetId)).toBe('member');
          }
        });
      }
    });
  }
});
