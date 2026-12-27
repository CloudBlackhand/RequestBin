import type { WorkspaceRole } from '@requestbin/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { hashPassword } from '../../src/lib/password';
import { createTestApp, type TestContext } from './helpers';

const PASSWORD = 'correct horse battery staple';

let ctx: TestContext;

interface Person {
  token: string;
  id: string;
  email: string;
}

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

async function founder(): Promise<Person & { workspaceId: string }> {
  const res = await call('POST', '/api/v1/auth/register', undefined, {
    email: 'founder@example.com',
    name: 'Founder',
    password: PASSWORD,
  });
  const { token, user } = res.json();
  const list = await call('GET', '/api/v1/workspaces', token);
  return { token, id: user.id, email: user.email, workspaceId: list.json().items[0].id };
}

async function addUser(name: string): Promise<Person> {
  const email = `${name}@example.com`;
  await ctx.teamStore.createUser({
    id: `usr_${name}`,
    email,
    name,
    passwordHash: await hashPassword(PASSWORD, 10),
    createdAt: ctx.clock.now,
  });
  const res = await call('POST', '/api/v1/auth/login', undefined, { email, password: PASSWORD });
  return { token: res.json().token, id: `usr_${name}`, email };
}

const tick = (ms = 1000) => {
  ctx.clock.now = new Date(ctx.clock.now.getTime() + ms);
};

async function join(owner: Person, workspaceId: string, person: Person, role: WorkspaceRole) {
  const invite = await call('POST', `/api/v1/workspaces/${workspaceId}/invites`, owner.token, {
    role,
  });
  ctx.clock.now = new Date(ctx.clock.now.getTime() + 1000);
  await call('POST', '/api/v1/invites/accept', person.token, { token: invite.json().token });
}

async function audit(workspaceId: string, token: string) {
  const res = await call('GET', `/api/v1/workspaces/${workspaceId}/audit`, token);
  expect(res.statusCode).toBe(200);
  return res.json().items as {
    actorType: string;
    actorId: string;
    actorLabel: string;
    action: string;
    targetType: string | null;
    targetId: string | null;
    targetLabel: string | null;
    details: Record<string, unknown> | null;
  }[];
}

const actions = (items: { action: string }[]) => items.map((i) => i.action);

describe('the audit log', () => {
  it('records sign-ins in every workspace the person belongs to', async () => {
    await start();
    const f = await founder();
    const second = await call('POST', '/api/v1/workspaces', f.token, { name: 'Second' });
    const secondId = second.json().id;
    // Registration itself signs the person in; an explicit login adds entries in each workspace.
    await call('POST', '/api/v1/auth/login', undefined, {
      email: 'founder@example.com',
      password: PASSWORD,
    });
    for (const workspaceId of [f.workspaceId, secondId]) {
      const items = await audit(workspaceId, f.token);
      expect(actions(items).filter((a) => a === 'sign-in').length).toBeGreaterThanOrEqual(1);
      const entry = items.find((i) => i.action === 'sign-in');
      expect(entry).toMatchObject({
        actorType: 'user',
        actorId: f.id,
        actorLabel: 'founder@example.com',
      });
    }
  });

  it('tells the story of invites, members, keys and bins, newest first', async () => {
    await start();
    const f = await founder();
    const member = await addUser('member');
    await join(f, f.workspaceId, member, 'member');

    // Key lifecycle and bin lifecycle first, while the member can still write.
    const key = await call('POST', `/api/v1/workspaces/${f.workspaceId}/keys`, f.token, {
      name: 'ci hooks',
      role: 'member',
    });
    const keyToken = key.json().token as string;
    const keyId = key.json().id as string;
    const bin = await call('POST', '/api/v1/bins', keyToken, { name: 'audit me' });
    expect(bin.statusCode).toBe(201);
    expect(bin.json().managementToken ?? null).toBeNull();
    const binId = bin.json().id as string;
    tick();
    expect((await call('DELETE', `/api/v1/bins/${binId}/requests`, member.token)).statusCode).toBe(
      204,
    );
    tick();
    await call('DELETE', `/api/v1/bins/${binId}`, keyToken);
    tick();
    // Role change, key revocation, retention, removal.
    await call('PATCH', `/api/v1/workspaces/${f.workspaceId}/members/${member.id}`, f.token, {
      role: 'viewer',
    });
    tick();
    await call('DELETE', `/api/v1/workspaces/${f.workspaceId}/keys/${keyId}`, f.token);
    tick();
    await call('PATCH', `/api/v1/workspaces/${f.workspaceId}`, f.token, {
      retentionSeconds: 86400,
    });
    tick();
    await call('DELETE', `/api/v1/workspaces/${f.workspaceId}/members/${member.id}`, f.token);

    const items = await audit(f.workspaceId, f.token);
    const byAction = (action: string) => items.filter((i) => i.action === action);

    // Newest first: the removal is the most recent write.
    expect(items[0]?.action).toBe('member-removed');

    expect(byAction('invite-created')).toHaveLength(1);
    expect(byAction('invite-accepted')[0]).toMatchObject({
      actorType: 'user',
      actorId: member.id,
    });
    expect(byAction('member-role-changed')[0]).toMatchObject({
      actorId: f.id,
      targetId: member.id,
      details: { from: 'member', to: 'viewer' },
    });
    // The target label survives the removal: the log still says who left.
    expect(byAction('member-removed')[0]).toMatchObject({
      targetId: member.id,
      targetLabel: 'member@example.com',
    });
    expect(byAction('key-created')[0]).toMatchObject({
      actorId: f.id,
      targetType: 'key',
      targetLabel: 'ci hooks',
      details: { role: 'member' },
    });
    expect(byAction('key-revoked')[0]).toMatchObject({ targetId: keyId, targetLabel: 'ci hooks' });
    // Bin writes carry the actor that did them: the key created and deleted, the person cleared.
    expect(byAction('bin-created')[0]).toMatchObject({
      actorType: 'key',
      actorId: keyId,
      actorLabel: 'ci hooks',
      targetType: 'bin',
      targetId: binId,
      targetLabel: 'audit me',
    });
    expect(byAction('bin-cleared')[0]).toMatchObject({
      actorType: 'user',
      actorId: member.id,
      targetId: binId,
    });
    expect(byAction('bin-deleted')[0]).toMatchObject({
      actorType: 'key',
      actorId: keyId,
      targetId: binId,
    });
    expect(byAction('retention-changed')[0]).toMatchObject({
      actorId: f.id,
      details: { retentionSeconds: 86400 },
    });
  });

  it('records invite-accepted when someone registers through the invitation', async () => {
    await start();
    const f = await founder();
    const invite = await call('POST', `/api/v1/workspaces/${f.workspaceId}/invites`, f.token, {
      role: 'member',
    });
    expect(invite.statusCode).toBe(201);
    const joined = await call('POST', '/api/v1/auth/register', undefined, {
      email: 'newcomer@example.com',
      name: 'Newcomer',
      password: PASSWORD,
      inviteToken: invite.json().token,
    });
    expect(joined.statusCode).toBe(201);

    const items = await audit(f.workspaceId, f.token);
    const accepted = items.filter((i) => i.action === 'invite-accepted');
    expect(accepted).toHaveLength(1);
    expect(accepted[0]).toMatchObject({
      actorType: 'user',
      actorId: joined.json().user.id,
      actorLabel: 'newcomer@example.com',
    });
  });

  it('never writes secrets into the log', async () => {
    await start();
    const f = await founder();
    const key = await call('POST', `/api/v1/workspaces/${f.workspaceId}/keys`, f.token, {
      name: 'secrets-check',
      role: 'member',
    });
    const keyToken = key.json().token as string;
    expect(keyToken).toMatch(/^rbk_/);
    const items = await audit(f.workspaceId, f.token);
    const dump = JSON.stringify(items);
    expect(dump).not.toContain(keyToken);
    expect(dump).not.toContain(keyToken.slice(4));
    expect(dump).not.toContain(f.token);
    expect(dump).not.toContain(PASSWORD);
  });

  it('is only readable by admins of that workspace', async () => {
    await start();
    const f = await founder();
    const member = await addUser('member');
    const viewer = await addUser('viewer');
    const stranger = await addUser('stranger');
    await join(f, f.workspaceId, member, 'member');
    await join(f, f.workspaceId, viewer, 'viewer');

    expect(
      (await call('GET', `/api/v1/workspaces/${f.workspaceId}/audit`, member.token)).statusCode,
    ).toBe(403);
    expect(
      (await call('GET', `/api/v1/workspaces/${f.workspaceId}/audit`, viewer.token)).statusCode,
    ).toBe(403);
    expect(
      (await call('GET', `/api/v1/workspaces/${f.workspaceId}/audit`, stranger.token)).statusCode,
    ).toBe(404);
    expect((await call('GET', `/api/v1/workspaces/${f.workspaceId}/audit`)).statusCode).toBe(401);
    const admin = await addUser('admin2');
    await join(f, f.workspaceId, admin, 'admin');
    expect(
      (await call('GET', `/api/v1/workspaces/${f.workspaceId}/audit`, admin.token)).statusCode,
    ).toBe(200);
  });

  it('stays inside its own workspace', async () => {
    await start();
    const f = await founder();
    const second = await call('POST', '/api/v1/workspaces', f.token, { name: 'Second' });
    await call('POST', `/api/v1/workspaces/${f.workspaceId}/keys`, f.token, {
      name: 'only-in-first',
      role: 'viewer',
    });
    const firstItems = await audit(f.workspaceId, f.token);
    const secondItems = await audit(second.json().id, f.token);
    expect(actions(firstItems)).toContain('key-created');
    expect(actions(secondItems)).not.toContain('key-created');
  });
});
