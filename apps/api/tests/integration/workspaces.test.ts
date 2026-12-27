import type { WorkspaceRole } from '@requestbin/shared';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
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

/** The first account: signs itself up and owns the first workspace. */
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

/** Puts a person in a workspace with a role, through the real invite flow. */
async function join(owner: Person, workspaceId: string, person: Person, role: WorkspaceRole) {
  const invite = await call('POST', `/api/v1/workspaces/${workspaceId}/invites`, owner.token, {
    role,
  });
  expect(invite.statusCode).toBe(201);
  ctx.clock.now = new Date(ctx.clock.now.getTime() + 1000);
  const accepted = await call('POST', '/api/v1/invites/accept', person.token, {
    token: invite.json().token,
  });
  expect(accepted.statusCode).toBe(200);
}

describe('the first account', () => {
  beforeEach(start);

  it('owns a workspace named after them', async () => {
    const f = await founder();
    const res = await call('GET', `/api/v1/workspaces/${f.workspaceId}`, f.token);
    expect(res.json()).toMatchObject({ name: "Founder's workspace", role: 'owner' });
  });
});

describe('workspaces', () => {
  beforeEach(start);

  it('lets any signed-in user create one and own it', async () => {
    const f = await founder();
    const bo = await addUser('bo');
    const res = await call('POST', '/api/v1/workspaces', bo.token, { name: '  Payments  ' });
    expect(res.statusCode).toBe(201);
    expect(res.json()).toMatchObject({ name: 'Payments', role: 'owner' });
    expect((await call('GET', '/api/v1/workspaces', bo.token)).json().items).toHaveLength(1);
    expect((await call('GET', '/api/v1/workspaces', f.token)).json().items).toHaveLength(1);
  });

  it('requires a name and a session', async () => {
    const f = await founder();
    expect((await call('POST', '/api/v1/workspaces', f.token, { name: '' })).statusCode).toBe(400);
    expect((await call('POST', '/api/v1/workspaces', undefined, { name: 'x' })).statusCode).toBe(
      401,
    );
  });

  it('is renamed by an admin and deleted by an owner only', async () => {
    const f = await founder();
    const admin = await addUser('admin');
    const member = await addUser('member');
    await join(f, f.workspaceId, admin, 'admin');
    await join(f, f.workspaceId, member, 'member');
    const url = `/api/v1/workspaces/${f.workspaceId}`;

    expect((await call('PATCH', url, member.token, { name: 'Nope' })).statusCode).toBe(403);
    const renamed = await call('PATCH', url, admin.token, { name: 'Renamed' });
    expect(renamed.json()).toMatchObject({ name: 'Renamed', role: 'admin' });

    expect((await call('DELETE', url, admin.token)).statusCode).toBe(403);
    expect((await call('DELETE', url, f.token)).statusCode).toBe(204);
    expect((await call('GET', url, f.token)).statusCode).toBe(404);
    expect((await call('GET', '/api/v1/workspaces', member.token)).json().items).toEqual([]);
  });
});

describe('members and roles', () => {
  let f: Person & { workspaceId: string };
  let admin: Person, member: Person, viewer: Person;
  let base: string;

  beforeEach(async () => {
    await start();
    f = await founder();
    [admin, member, viewer] = await Promise.all([
      addUser('admin'),
      addUser('member'),
      addUser('viewer'),
    ]);
    await join(f, f.workspaceId, admin, 'admin');
    await join(f, f.workspaceId, member, 'member');
    await join(f, f.workspaceId, viewer, 'viewer');
    base = `/api/v1/workspaces/${f.workspaceId}/members`;
  });

  it('lists members for everyone in the workspace, without secrets', async () => {
    for (const who of [f, admin, member, viewer]) {
      const res = await call('GET', base, who.token);
      expect(res.statusCode).toBe(200);
      expect(res.json().items.map((m: { role: string }) => m.role)).toEqual([
        'owner',
        'admin',
        'member',
        'viewer',
      ]);
      expect(JSON.stringify(res.json())).not.toMatch(/password|scrypt|token/i);
    }
  });

  it('lets an admin manage roles up to admin, not owners', async () => {
    const promote = await call('PATCH', `${base}/${viewer.id}`, admin.token, { role: 'admin' });
    expect(promote.statusCode).toBe(200);
    expect(promote.json().role).toBe('admin');
    expect(
      (await call('PATCH', `${base}/${member.id}`, admin.token, { role: 'owner' })).statusCode,
    ).toBe(403);
    expect(
      (await call('PATCH', `${base}/${f.id}`, admin.token, { role: 'member' })).statusCode,
    ).toBe(403);
    expect((await call('DELETE', `${base}/${f.id}`, admin.token)).statusCode).toBe(403);
  });

  it('does not let a member or a viewer change anyone', async () => {
    for (const who of [member, viewer]) {
      expect(
        (await call('PATCH', `${base}/${viewer.id}`, who.token, { role: 'admin' })).statusCode,
      ).toBe(403);
      expect((await call('DELETE', `${base}/${admin.id}`, who.token)).statusCode).toBe(403);
    }
  });

  it('lets an owner make another owner and then step down', async () => {
    expect(
      (await call('PATCH', `${base}/${admin.id}`, f.token, { role: 'owner' })).statusCode,
    ).toBe(200);
    expect((await call('PATCH', `${base}/${f.id}`, f.token, { role: 'member' })).statusCode).toBe(
      200,
    );
    expect((await call('GET', base, f.token)).statusCode).toBe(200);
  });

  it('never leaves a workspace without an owner', async () => {
    const demote = await call('PATCH', `${base}/${f.id}`, f.token, { role: 'admin' });
    expect(demote.statusCode).toBe(409);
    expect(demote.json().error.code).toBe('LAST_OWNER');
    const leave = await call('DELETE', `${base}/${f.id}`, f.token);
    expect(leave.statusCode).toBe(409);
    expect(leave.json().error.code).toBe('LAST_OWNER');
  });

  it('lets anyone leave, and removes the access with them', async () => {
    expect((await call('DELETE', `${base}/${viewer.id}`, viewer.token)).statusCode).toBe(204);
    expect((await call('GET', base, viewer.token)).statusCode).toBe(404);
    expect((await call('DELETE', `${base}/${member.id}`, admin.token)).statusCode).toBe(204);
    expect((await call('GET', base, member.token)).statusCode).toBe(404);
  });

  it('answers 404 for a user who is not a member', async () => {
    expect((await call('PATCH', `${base}/usr_ghost`, f.token, { role: 'viewer' })).statusCode).toBe(
      404,
    );
    expect((await call('DELETE', `${base}/usr_ghost`, f.token)).statusCode).toBe(404);
  });

  it('rejects a role that does not exist', async () => {
    expect(
      (await call('PATCH', `${base}/${viewer.id}`, f.token, { role: 'root' })).statusCode,
    ).toBe(400);
  });
});

describe('invitations', () => {
  let f: Person & { workspaceId: string };
  let invites: string;

  beforeEach(async () => {
    await start();
    f = await founder();
    invites = `/api/v1/workspaces/${f.workspaceId}/invites`;
  });

  it('creates a link that is shown once, and lists it without the secret', async () => {
    const res = await call('POST', invites, f.token, { role: 'member' });
    expect(res.statusCode).toBe(201);
    const body = res.json();
    expect(body.token).toMatch(/^rbi_[A-Za-z0-9_-]{43}$/);
    expect(body.link).toBe(`http://web.test/invite#token=${body.token}`);
    expect(body).toMatchObject({ role: 'member', email: null });

    const list = await call('GET', invites, f.token);
    expect(list.json().items).toHaveLength(1);
    expect(JSON.stringify(list.json())).not.toContain(body.token);
    const stored = await ctx.teamStore.getInviteByTokenHash(
      (await import('../../src/lib/security')).hashToken(body.token),
    );
    expect(stored?.id).toBe(body.id);
  });

  it('only lets owners invite owners, and caps the lifetime', async () => {
    const admin = await addUser('admin');
    await join(f, f.workspaceId, admin, 'admin');
    expect((await call('POST', invites, admin.token, { role: 'owner' })).statusCode).toBe(403);
    expect((await call('POST', invites, admin.token, { role: 'admin' })).statusCode).toBe(201);
    expect((await call('POST', invites, f.token, { role: 'owner' })).statusCode).toBe(201);
    expect(
      (await call('POST', invites, f.token, { role: 'member', ttlSeconds: 31 * 86_400 }))
        .statusCode,
    ).toBe(400);
  });

  it('shows what an invitation is for, to anyone holding the token', async () => {
    const { token } = (await call('POST', invites, f.token, { role: 'viewer' })).json();
    const res = await call('POST', '/api/v1/invites/preview', undefined, { token });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({
      workspaceName: "Founder's workspace",
      role: 'viewer',
      email: null,
    });
    expect(JSON.stringify(res.json())).not.toContain(f.workspaceId);
  });

  it('lets a new person create an account through it, which signs them in', async () => {
    const { token } = (await call('POST', invites, f.token, { role: 'member' })).json();
    const res = await call('POST', '/api/v1/auth/register', undefined, {
      email: 'new@example.com',
      name: 'New',
      password: PASSWORD,
      inviteToken: token,
    });
    expect(res.statusCode).toBe(201);
    const mine = await call('GET', '/api/v1/workspaces', res.json().token);
    expect(mine.json().items).toEqual([
      expect.objectContaining({ id: f.workspaceId, role: 'member' }),
    ]);
  });

  it('lets an existing user join with it', async () => {
    const bo = await addUser('bo');
    const { token } = (await call('POST', invites, f.token, { role: 'admin' })).json();
    const res = await call('POST', '/api/v1/invites/accept', bo.token, { token });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ id: f.workspaceId, role: 'admin' });
  });

  it('works once', async () => {
    const [bo, cy] = await Promise.all([addUser('bo'), addUser('cy')]);
    const { token } = (await call('POST', invites, f.token, { role: 'member' })).json();
    expect((await call('POST', '/api/v1/invites/accept', bo.token, { token })).statusCode).toBe(
      200,
    );
    const again = await call('POST', '/api/v1/invites/accept', cy.token, { token });
    expect(again.statusCode).toBe(404);
    expect(again.json().error.code).toBe('INVITE_INVALID');
  });

  it('answers the same for unknown, used, revoked and expired invitations', async () => {
    const bo = await addUser('bo');
    const used = (await call('POST', invites, f.token, { role: 'member' })).json();
    await call('POST', '/api/v1/invites/accept', bo.token, { token: used.token });
    const revoked = (await call('POST', invites, f.token, { role: 'member' })).json();
    expect((await call('DELETE', `${invites}/${revoked.id}`, f.token)).statusCode).toBe(204);
    const expired = (
      await call('POST', invites, f.token, { role: 'member', ttlSeconds: 60 })
    ).json();
    ctx.clock.now = new Date(ctx.clock.now.getTime() + 120_000);

    const bodies = [];
    for (const token of [used.token, revoked.token, expired.token, 'rbi_unknown']) {
      const res = await call('POST', '/api/v1/invites/preview', undefined, { token });
      expect(res.statusCode).toBe(404);
      bodies.push(res.json());
    }
    expect(new Set(bodies.map((b) => JSON.stringify(b))).size).toBe(1);
    expect(bodies[0].error.code).toBe('INVITE_INVALID');
  });

  it('tells someone who already belongs that they do, and keeps the invitation for others', async () => {
    const bo = await addUser('bo');
    const { token } = (await call('POST', invites, f.token, { role: 'member' })).json();
    const mine = await call('POST', '/api/v1/invites/accept', f.token, { token });
    expect(mine.statusCode).toBe(409);
    expect(mine.json().error.code).toBe('ALREADY_MEMBER');
    expect((await call('POST', '/api/v1/invites/accept', bo.token, { token })).statusCode).toBe(
      200,
    );
  });

  it('can be locked to an e-mail address', async () => {
    const bo = await addUser('bo');
    const cy = await addUser('cy');
    const { token } = (
      await call('POST', invites, f.token, { role: 'member', email: 'Bo@Example.com' })
    ).json();
    expect((await call('POST', '/api/v1/invites/accept', cy.token, { token })).statusCode).toBe(
      404,
    );
    const wrongSignUp = await call('POST', '/api/v1/auth/register', undefined, {
      email: 'someone@example.com',
      name: 'Someone',
      password: PASSWORD,
      inviteToken: token,
    });
    expect(wrongSignUp.statusCode).toBe(404);
    expect(await ctx.teamStore.getUserByEmail('someone@example.com')).toBeNull();
    expect((await call('POST', '/api/v1/invites/accept', bo.token, { token })).statusCode).toBe(
      200,
    );
  });

  it('does not create an account over an existing e-mail, and keeps the invitation', async () => {
    await addUser('bo');
    const { token } = (await call('POST', invites, f.token, { role: 'member' })).json();
    const res = await call('POST', '/api/v1/auth/register', undefined, {
      email: 'bo@example.com',
      name: 'Imposter',
      password: PASSWORD,
      inviteToken: token,
    });
    expect(res.statusCode).toBe(409);
    expect(res.json().error.code).toBe('EMAIL_TAKEN');
    expect((await call('POST', '/api/v1/invites/preview', undefined, { token })).statusCode).toBe(
      200,
    );
  });

  it('lets exactly one of several simultaneous sign-ups use an invitation', async () => {
    const { token } = (await call('POST', invites, f.token, { role: 'member' })).json();
    const results = await Promise.all(
      Array.from({ length: 5 }, (_, i) =>
        call('POST', '/api/v1/auth/register', undefined, {
          email: `race${i}@example.com`,
          name: `Race ${i}`,
          password: PASSWORD,
          inviteToken: token,
        }),
      ),
    );
    expect(results.filter((r) => r.statusCode === 201)).toHaveLength(1);
    expect(results.filter((r) => r.statusCode === 404)).toHaveLength(4);
  });

  it('can be revoked by an admin, not by a member', async () => {
    const member = await addUser('member');
    await join(f, f.workspaceId, member, 'member');
    const inv = (await call('POST', invites, f.token, { role: 'viewer' })).json();
    expect((await call('GET', invites, member.token)).statusCode).toBe(403);
    expect((await call('DELETE', `${invites}/${inv.id}`, member.token)).statusCode).toBe(403);
    expect((await call('DELETE', `${invites}/${inv.id}`, f.token)).statusCode).toBe(204);
    expect((await call('DELETE', `${invites}/${inv.id}`, f.token)).statusCode).toBe(404);
    expect((await call('GET', invites, f.token)).json().items).toEqual([]);
  });

  it('does not let registration open up for people without an invitation', async () => {
    const res = await call('POST', '/api/v1/auth/register', undefined, {
      email: 'walkin@example.com',
      name: 'Walk In',
      password: PASSWORD,
    });
    expect(res.statusCode).toBe(403);
    expect(res.json().error.code).toBe('REGISTRATION_CLOSED');
  });
});
