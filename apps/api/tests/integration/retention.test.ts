import { afterEach, describe, expect, it } from 'vitest';
import { hashPassword } from '../../src/lib/password';
import { runWorkspaceRetention } from '../../src/modules/storage/workspace-retention';
import { createTestApp, type TestContext } from './helpers';

const PASSWORD = 'correct horse battery staple';

let ctx: TestContext;

async function start() {
  ctx = await createTestApp({
    AUTH_MODE: 'optional',
    RATE_LIMIT_ENABLED: 'false',
    MAX_BIN_TTL_SECONDS: String(30 * 86400),
  });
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

async function addMember(workspaceId: string, ownerToken: string, name: string) {
  const email = `${name}@example.com`;
  await ctx.teamStore.createUser({
    id: `usr_${name}`,
    email,
    name,
    passwordHash: await hashPassword(PASSWORD, 10),
    createdAt: ctx.clock.now,
  });
  const res = await call('POST', '/api/v1/auth/login', undefined, { email, password: PASSWORD });
  const invite = await call('POST', `/api/v1/workspaces/${workspaceId}/invites`, ownerToken, {
    role: 'member',
  });
  await call('POST', '/api/v1/invites/accept', res.json().token, { token: invite.json().token });
  return { token: res.json().token as string, id: `usr_${name}` };
}

describe('workspace retention settings', () => {
  it('is null until an admin sets it, and null again when lifted', async () => {
    await start();
    const f = await founder();
    const get = () => call('GET', `/api/v1/workspaces/${f.workspaceId}`, f.token);
    expect((await get()).json().retentionSeconds).toBeNull();

    const set = await call('PATCH', `/api/v1/workspaces/${f.workspaceId}`, f.token, {
      retentionSeconds: 604800,
    });
    expect(set.statusCode).toBe(200);
    expect((await get()).json().retentionSeconds).toBe(604800);

    const lifted = await call('PATCH', `/api/v1/workspaces/${f.workspaceId}`, f.token, {
      retentionSeconds: null,
    });
    expect(lifted.statusCode).toBe(200);
    expect((await get()).json().retentionSeconds).toBeNull();
  });

  it('rejects caps below an hour and non-integers', async () => {
    await start();
    const f = await founder();
    for (const retentionSeconds of [3599, 60.5, -1]) {
      const res = await call('PATCH', `/api/v1/workspaces/${f.workspaceId}`, f.token, {
        retentionSeconds,
      });
      expect(res.statusCode).toBe(400);
    }
  });

  it('is not for members or viewers to change', async () => {
    await start();
    const f = await founder();
    const member = await addMember(f.workspaceId, f.token, 'member');
    const res = await call('PATCH', `/api/v1/workspaces/${f.workspaceId}`, member.token, {
      retentionSeconds: 86400,
    });
    expect(res.statusCode).toBe(403);
  });

  it('still renames when only the name is given', async () => {
    await start();
    const f = await founder();
    const res = await call('PATCH', `/api/v1/workspaces/${f.workspaceId}`, f.token, {
      name: 'Renamed',
    });
    expect(res.statusCode).toBe(200);
    expect((await call('GET', `/api/v1/workspaces/${f.workspaceId}`, f.token)).json().name).toBe(
      'Renamed',
    );
  });
});

describe('retention enforcement', () => {
  async function workspaceBin(token: string, workspaceId: string, name: string) {
    // A 30-day TTL keeps the bin naturally live, so only workspace retention can remove it.
    const res = await call('POST', '/api/v1/bins', token, {
      workspaceId,
      name,
      ttlSeconds: 30 * 86400,
    });
    expect(res.statusCode).toBe(201);
    return res.json().id as string;
  }

  const runJob = () => runWorkspaceRetention(ctx.store, ctx.teamStore, ctx.clock.now);

  it('purges bins and audit entries past the cap, and keeps what is inside it', async () => {
    await start();
    const f = await founder();
    const capSeconds = 7 * 86400;
    await call('PATCH', `/api/v1/workspaces/${f.workspaceId}`, f.token, {
      retentionSeconds: capSeconds,
    });

    // A bin created now, and one created eight days ago (past the 7-day cap).
    const freshId = await workspaceBin(f.token, f.workspaceId, 'fresh');
    ctx.clock.now = new Date(ctx.clock.now.getTime() - 8 * 86400 * 1000);
    const staleId = await workspaceBin(f.token, f.workspaceId, 'stale');
    ctx.clock.now = new Date(ctx.clock.now.getTime() + 8 * 86400 * 1000);

    // Both bins are naturally live before the job runs.
    expect((await call('GET', `/api/v1/bins/${staleId}`, f.token)).statusCode).toBe(200);
    await runJob();

    expect((await call('GET', `/api/v1/bins/${freshId}`, f.token)).statusCode).toBe(200);
    // Naturally live before the job runs: the cap is the only thing that can remove it.
    expect((await call('GET', `/api/v1/bins/${staleId}`, f.token)).statusCode).not.toBe(200);

    const audit = (await call('GET', `/api/v1/workspaces/${f.workspaceId}/audit`, f.token)).json()
      .items as { targetLabel: string | null; action: string }[];
    const staleCreations = audit.filter(
      (e) => e.action === 'bin-created' && e.targetLabel === 'stale',
    );
    expect(staleCreations).toHaveLength(0);
    const freshCreations = audit.filter(
      (e) => e.action === 'bin-created' && e.targetLabel === 'fresh',
    );
    expect(freshCreations).toHaveLength(1);
  });

  it('does not touch workspaces without a cap', async () => {
    await start();
    const f = await founder();
    ctx.clock.now = new Date(ctx.clock.now.getTime() - 90 * 86400 * 1000);
    const ancientId = await workspaceBin(f.token, f.workspaceId, 'ancient');
    ctx.clock.now = new Date(ctx.clock.now.getTime() + 90 * 86400 * 1000);
    await runJob();
    // The bin is long expired naturally, but its tombstone survives: 410 BIN_EXPIRED, not a
    // hard-deleted 401. The job only purges what a workspace cap covers.
    const res = await call('GET', `/api/v1/bins/${ancientId}`, f.token);
    expect(res.statusCode).toBe(410);
    expect(res.json().error.code).toBe('BIN_EXPIRED');
  });

  it('keeps the retention-changed entry itself only inside the cap', async () => {
    await start();
    const f = await founder();
    // Set the cap ten days in the past, so the entry is already too old when the job runs.
    ctx.clock.now = new Date(ctx.clock.now.getTime() - 10 * 86400 * 1000);
    await call('PATCH', `/api/v1/workspaces/${f.workspaceId}`, f.token, {
      retentionSeconds: 7 * 86400,
    });
    ctx.clock.now = new Date(ctx.clock.now.getTime() + 10 * 86400 * 1000);
    await runJob();
    const audit = (await call('GET', `/api/v1/workspaces/${f.workspaceId}/audit`, f.token)).json()
      .items as { action: string }[];
    expect(audit.filter((e) => e.action === 'retention-changed')).toHaveLength(0);
  });
});
