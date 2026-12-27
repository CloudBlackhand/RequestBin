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

const capture = (
  binId: string,
  path: string,
  headers: Record<string, string> = {},
  body?: string,
) => ctx.app.inject({ method: 'POST', url: `/b/${binId}${path}`, headers, payload: body ?? '' });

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

async function workspaceBin(token: string, workspaceId: string, name: string) {
  const res = await call('POST', '/api/v1/bins', token, { workspaceId, name });
  expect(res.statusCode).toBe(201);
  return res.json().id as string;
}

describe('workspace-wide search', () => {
  it('finds text across bins and says which bin each hit came from', async () => {
    await start();
    const f = await founder();
    const hooks = await workspaceBin(f.token, f.workspaceId, 'hooks');
    const deploys = await workspaceBin(f.token, f.workspaceId, 'deploys');
    await capture(hooks, '/stripe?mode=live', { 'content-type': 'text/plain' }, 'payment here');
    await capture(deploys, '/ci', { 'content-type': 'text/plain' }, 'payment there');
    await capture(deploys, '/unrelated', { 'content-type': 'text/plain' }, 'nothing');

    const res = await call('GET', `/api/v1/workspaces/${f.workspaceId}/search?q=payment`, f.token);
    expect(res.statusCode).toBe(200);
    const { items, truncated } = res.json();
    expect(truncated).toBe(false);
    expect(items).toHaveLength(2);
    const byBin = Object.fromEntries(items.map((i: { binName: string }) => [i.binName, i]));
    expect(byBin.hooks.binId).toBe(hooks);
    expect(byBin.deploys.binId).toBe(deploys);
    expect(byBin.hooks.matches).toContain('body');
  });

  it('matches method, path, query and headers like the single-bin search', async () => {
    await start();
    const f = await founder();
    const binId = await workspaceBin(f.token, f.workspaceId, 'hooks');
    await capture(binId, '/webhook?src=octopus', { 'x-hook-name': 'octopus-deploy' });
    for (const q of ['octopus-deploy', 'octopus', 'webhook']) {
      const res = await call(
        'GET',
        `/api/v1/workspaces/${f.workspaceId}/search?q=${encodeURIComponent(q)}`,
        f.token,
      );
      expect(res.json().items.length, q).toBeGreaterThanOrEqual(1);
    }
  });

  it('never searches credential header values', async () => {
    await start();
    const f = await founder();
    const binId = await workspaceBin(f.token, f.workspaceId, 'hooks');
    await capture(binId, '/', { authorization: 'Bearer zelda-secret-value' });
    const res = await call(
      'GET',
      `/api/v1/workspaces/${f.workspaceId}/search?q=zelda-secret-value`,
      f.token,
    );
    expect(res.json().items).toHaveLength(0);
  });

  it('does not search other workspaces or anonymous bins', async () => {
    await start();
    const f = await founder();
    const mine = await workspaceBin(f.token, f.workspaceId, 'mine');
    await capture(mine, '/', { 'content-type': 'text/plain' }, 'platypus');
    // An anonymous bin with the same text must not show up.
    const anon = await call('POST', '/api/v1/bins', undefined, {});
    await capture(anon.json().id, '/', { 'content-type': 'text/plain' }, 'platypus');
    // Nor a bin of a different workspace.
    const other = await call('POST', '/api/v1/workspaces', f.token, { name: 'Other' });
    const foreign = await workspaceBin(f.token, other.json().id, 'foreign');
    await capture(foreign, '/', { 'content-type': 'text/plain' }, 'platypus');

    const res = await call('GET', `/api/v1/workspaces/${f.workspaceId}/search?q=platypus`, f.token);
    const items = res.json().items;
    expect(items).toHaveLength(1);
    expect(items[0].binId).toBe(mine);
  });

  it('is open to viewers, closed to strangers', async () => {
    await start();
    const f = await founder();
    const viewer = await addUser('viewer');
    const stranger = await addUser('stranger');
    await join(f.token, f.workspaceId, viewer, 'viewer');
    const url = `/api/v1/workspaces/${f.workspaceId}/search?q=x`;
    expect((await call('GET', url, viewer.token)).statusCode).toBe(200);
    expect((await call('GET', url, stranger.token)).statusCode).toBe(404);
    expect((await call('GET', url)).statusCode).toBe(401);
  });

  it('answers viewer keys too', async () => {
    await start();
    const f = await founder();
    const key = await call('POST', `/api/v1/workspaces/${f.workspaceId}/keys`, f.token, {
      name: 'reader',
      role: 'viewer',
    });
    const binId = await workspaceBin(f.token, f.workspaceId, 'hooks');
    await capture(binId, '/', { 'content-type': 'text/plain' }, 'wombat');
    const res = await call(
      'GET',
      `/api/v1/workspaces/${f.workspaceId}/search?q=wombat`,
      key.json().token,
    );
    expect(res.statusCode).toBe(200);
    expect(res.json().items).toHaveLength(1);
  });
});
