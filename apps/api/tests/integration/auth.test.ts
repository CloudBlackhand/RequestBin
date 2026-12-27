import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { hashPassword } from '../../src/lib/password';
import { hashToken } from '../../src/lib/security';
import { createTestApp, type TestContext } from './helpers';

const PASSWORD = 'correct horse battery staple';

let ctx: TestContext;

async function start(overrides: Record<string, string> = {}) {
  ctx = await createTestApp({ AUTH_MODE: 'optional', RATE_LIMIT_ENABLED: 'false', ...overrides });
}
afterEach(() => ctx.app.close());

const post = (url: string, payload?: object, headers: Record<string, string> = {}) =>
  ctx.app.inject({ method: 'POST', url, payload, headers });
const bearer = (token: string) => ({ authorization: `Bearer ${token}` });

const register = (over: object = {}) =>
  post('/api/v1/auth/register', {
    email: 'ana@example.com',
    name: 'Ana',
    password: PASSWORD,
    ...over,
  });

const login = (email = 'ana@example.com', password = PASSWORD) =>
  post('/api/v1/auth/login', { email, password });

describe('AUTH_MODE=off', () => {
  beforeEach(() => start({ AUTH_MODE: 'off' }));

  it('has no account routes at all, so existing installs are untouched', async () => {
    for (const [method, url] of [
      ['GET', '/api/v1/auth/config'],
      ['POST', '/api/v1/auth/register'],
      ['POST', '/api/v1/auth/login'],
      ['GET', '/api/v1/auth/me'],
    ] as const) {
      const res = await ctx.app.inject({ method, url });
      expect(res.statusCode, `${method} ${url}`).toBe(404);
      expect(res.json().error.code).toBe('NOT_FOUND');
    }
  });

  it('still creates and uses anonymous bins', async () => {
    const res = await post('/api/v1/bins', {});
    expect(res.statusCode).toBe(201);
  });
});

describe('auth config', () => {
  beforeEach(() => start());

  it('tells the dashboard the mode and whether the first account can still be created', async () => {
    const before = await ctx.app.inject({ method: 'GET', url: '/api/v1/auth/config' });
    expect(before.json()).toEqual({ mode: 'optional', registrationOpen: true });
    await register();
    const after = await ctx.app.inject({ method: 'GET', url: '/api/v1/auth/config' });
    expect(after.json()).toEqual({ mode: 'optional', registrationOpen: false });
  });
});

describe('register', () => {
  beforeEach(() => start());

  it('creates the first account and signs it in', async () => {
    const res = await register({ email: '  Ana@Example.COM ' });
    expect(res.statusCode).toBe(201);
    const body = res.json();
    expect(body.token).toMatch(/^rbs_[A-Za-z0-9_-]{43}$/);
    expect(body.user).toMatchObject({ email: 'ana@example.com', name: 'Ana' });
    expect(body.user.id).toMatch(/^usr_/);
    expect(new Date(body.expiresAt).getTime()).toBeGreaterThan(ctx.clock.now.getTime());
    expect(JSON.stringify(body)).not.toMatch(/password|scrypt/i);
  });

  it('stores a hash and a token hash, never the password or the token', async () => {
    const body = (await register()).json();
    const user = await ctx.teamStore.getUserByEmail('ana@example.com');
    expect(user?.passwordHash).toMatch(/^scrypt\$10\$8\$1\$/);
    expect(user?.passwordHash).not.toContain(PASSWORD);
    const session = await ctx.teamStore.getSessionByTokenHash(hashToken(body.token));
    expect(session?.userId).toBe(body.user.id);
    expect(await ctx.teamStore.getSessionByTokenHash(body.token)).toBeNull();
  });

  it('is closed once the first account exists', async () => {
    await register();
    const res = await register({ email: 'bo@example.com' });
    expect(res.statusCode).toBe(403);
    expect(res.json().error.code).toBe('REGISTRATION_CLOSED');
  });

  it('lets exactly one of several simultaneous sign-ups in', async () => {
    const results = await Promise.all(
      Array.from({ length: 5 }, (_, i) => register({ email: `race${i}@example.com` })),
    );
    expect(results.filter((r) => r.statusCode === 201)).toHaveLength(1);
    expect(results.filter((r) => r.statusCode === 403)).toHaveLength(4);
    expect(await ctx.teamStore.countUsers()).toBe(1);
  });

  it('validates the input', async () => {
    for (const bad of [
      { email: 'not-an-email' },
      { email: '' },
      { name: '' },
      { name: 'x'.repeat(101) },
      { password: 'short' },
      { password: 'x'.repeat(129) },
      { password: undefined },
    ]) {
      const res = await register(bad);
      expect(res.statusCode, JSON.stringify(bad)).toBe(400);
    }
    expect(await ctx.teamStore.countUsers()).toBe(0);
  });
});

describe('login and sessions', () => {
  beforeEach(async () => {
    await start();
    await register();
  });

  it('signs in with the right password, in any letter case of the e-mail', async () => {
    const res = await login('ANA@example.com');
    expect(res.statusCode).toBe(200);
    expect(res.json().token).toMatch(/^rbs_/);
    const me = await ctx.app.inject({
      method: 'GET',
      url: '/api/v1/auth/me',
      headers: bearer(res.json().token),
    });
    expect(me.statusCode).toBe(200);
    expect(me.json()).toEqual({
      user: expect.objectContaining({ email: 'ana@example.com', name: 'Ana' }),
    });
    expect(JSON.stringify(me.json())).not.toMatch(/password|scrypt/i);
  });

  it('gives the same answer for a wrong password and an unknown account', async () => {
    const wrong = await login('ana@example.com', 'not the password!!');
    const unknown = await login('nobody@example.com');
    expect(wrong.statusCode).toBe(401);
    expect(unknown.statusCode).toBe(401);
    expect(wrong.json()).toEqual(unknown.json());
    expect(wrong.json().error.code).toBe('INVALID_CREDENTIALS');
  });

  it('rejects malformed login bodies without a hint about accounts', async () => {
    for (const body of [{}, { email: 'ana@example.com' }, { password: PASSWORD }, { email: 1 }]) {
      expect((await post('/api/v1/auth/login', body)).statusCode).toBe(400);
    }
  });

  it('upgrades a hash made with a lower cost on the next sign-in', async () => {
    await ctx.app.close();
    await start({ PASSWORD_SCRYPT_LOG_N: '11' });
    await ctx.teamStore.createUser({
      id: 'usr_old',
      email: 'old@example.com',
      name: 'Old',
      passwordHash: await hashPassword(PASSWORD, 10),
      createdAt: ctx.clock.now,
    });
    expect((await login('old@example.com')).statusCode).toBe(200);
    const user = await ctx.teamStore.getUserByEmail('old@example.com');
    expect(user?.passwordHash).toMatch(/^scrypt\$11\$/);
    expect((await login('old@example.com')).statusCode).toBe(200);
  });

  it('requires a valid session for /me', async () => {
    for (const headers of [{}, bearer('rbs_nope'), { authorization: 'Basic abc' }]) {
      const res = await ctx.app.inject({ method: 'GET', url: '/api/v1/auth/me', headers });
      expect(res.statusCode).toBe(401);
      expect(res.json().error.code).toBe('UNAUTHORIZED');
    }
  });

  it('expires a session after SESSION_TTL_SECONDS', async () => {
    const { token } = (await login()).json();
    const me = () =>
      ctx.app.inject({ method: 'GET', url: '/api/v1/auth/me', headers: bearer(token) });
    expect((await me()).statusCode).toBe(200);
    ctx.clock.now = new Date(ctx.clock.now.getTime() + 7 * 86_400_000 + 1000);
    expect((await me()).statusCode).toBe(401);
  });

  it('logs out only the session that asked', async () => {
    const a = (await login()).json().token;
    const b = (await login()).json().token;
    const out = await post('/api/v1/auth/logout', undefined, bearer(a));
    expect(out.statusCode).toBe(204);
    const me = (token: string) =>
      ctx.app.inject({ method: 'GET', url: '/api/v1/auth/me', headers: bearer(token) });
    expect((await me(a)).statusCode).toBe(401);
    expect((await me(b)).statusCode).toBe(200);
  });

  it('requires a session to log out or to change the password', async () => {
    expect((await post('/api/v1/auth/logout')).statusCode).toBe(401);
    expect(
      (
        await post('/api/v1/auth/password', {
          currentPassword: PASSWORD,
          newPassword: 'x'.repeat(12),
        })
      ).statusCode,
    ).toBe(401);
  });
});

describe('changing the password', () => {
  const NEW = 'a different long passphrase';
  beforeEach(async () => {
    await start();
    await register();
  });

  it('needs the current password', async () => {
    const { token } = (await login()).json();
    const res = await post(
      '/api/v1/auth/password',
      { currentPassword: 'wrong wrong wrong', newPassword: NEW },
      bearer(token),
    );
    expect(res.statusCode).toBe(401);
    expect(res.json().error.code).toBe('INVALID_CREDENTIALS');
    expect((await login()).statusCode).toBe(200);
  });

  it('applies the new password, keeps this session and ends the others', async () => {
    const current = (await login()).json().token;
    const other = (await login()).json().token;
    const res = await post(
      '/api/v1/auth/password',
      { currentPassword: PASSWORD, newPassword: NEW },
      bearer(current),
    );
    expect(res.statusCode).toBe(204);

    const me = (token: string) =>
      ctx.app.inject({ method: 'GET', url: '/api/v1/auth/me', headers: bearer(token) });
    expect((await me(current)).statusCode).toBe(200);
    expect((await me(other)).statusCode).toBe(401);
    expect((await login('ana@example.com', PASSWORD)).statusCode).toBe(401);
    expect((await login('ana@example.com', NEW)).statusCode).toBe(200);
  });

  it('holds the new password to the same rules', async () => {
    const { token } = (await login()).json();
    const res = await post(
      '/api/v1/auth/password',
      { currentPassword: PASSWORD, newPassword: 'short' },
      bearer(token),
    );
    expect(res.statusCode).toBe(400);
  });
});

describe('rate limits', () => {
  it('slows repeated attempts on one account, whatever the address', async () => {
    await start({
      RATE_LIMIT_ENABLED: 'true',
      RATE_LIMIT_LOGIN_ACCOUNT_MAX: '3',
      RATE_LIMIT_AUTH_MAX: '100',
    });
    await register();
    const statuses: number[] = [];
    for (let i = 0; i < 5; i++)
      statuses.push((await login('ana@example.com', 'wrong password!!')).statusCode);
    expect(statuses).toEqual([401, 401, 401, 429, 429]);
    expect((await login('other@example.com', 'wrong password!!')).statusCode).toBe(401);
  });

  it('slows an address that hammers the sign-in routes', async () => {
    await start({ RATE_LIMIT_ENABLED: 'true', RATE_LIMIT_AUTH_MAX: '4' });
    const statuses: number[] = [];
    for (let i = 0; i < 6; i++) statuses.push((await login(`u${i}@example.com`)).statusCode);
    expect(statuses).toEqual([401, 401, 401, 401, 429, 429]);
  });
});
