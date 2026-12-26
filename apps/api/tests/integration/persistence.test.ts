import type { CreateBinResponse, RequestListResponse } from '@requestbin/shared';
import { describe, expect, it } from 'vitest';
import { buildApp } from '../../src/app';
import { runCleanup, startRetentionCleanup } from '../../src/modules/storage/retention-cleanup';
import { createBin, createTestApp, testConfig } from './helpers';

describe('persistence and retention', () => {
  it('keeps bins and captured requests when the application is restarted', async () => {
    const first = await createTestApp();
    const { bin, auth } = await createBin(first.app);
    await first.app.inject({ method: 'POST', url: `/b/${bin.id}?x=1`, payload: 'hello' });
    await first.app.close();

    const second = await buildApp({
      config: testConfig(),
      store: first.store,
      clock: () => first.clock.now,
    });
    const list = await second.inject({
      method: 'GET',
      url: `/api/v1/bins/${bin.id}/requests`,
      headers: auth,
    });
    expect(list.statusCode).toBe(200);
    expect(list.json<RequestListResponse>().items).toHaveLength(1);
    const capture = await second.inject({ method: 'POST', url: `/b/${bin.id}`, payload: 'again' });
    expect(capture.statusCode).toBe(200);
    await second.close();
  });

  it('cleanup removes expired bins and keeps live ones', async () => {
    const ctx = await createTestApp();
    const short = await createBin(ctx.app, { ttlSeconds: 60 });
    const long = await createBin(ctx.app, { ttlSeconds: 3600 });
    await ctx.app.inject({ method: 'POST', url: `/b/${short.bin.id}` });

    const later = new Date(ctx.clock.now.getTime() + 120_000);
    expect(await runCleanup(ctx.store, later)).toBe(1);
    expect(await ctx.store.getBin(short.bin.id)).toBeNull();
    expect(await ctx.store.countRequests(short.bin.id)).toBe(0);
    expect(await ctx.store.getBin(long.bin.id)).not.toBeNull();
    await ctx.app.close();
  });

  it('cleanup also purges deleted bins', async () => {
    const ctx = await createTestApp();
    const { bin, auth } = await createBin(ctx.app);
    await ctx.app.inject({ method: 'DELETE', url: `/api/v1/bins/${bin.id}`, headers: auth });
    expect(await runCleanup(ctx.store, ctx.clock.now)).toBe(1);
    expect(await ctx.store.getBin(bin.id)).toBeNull();
    await ctx.app.close();
  });

  it('keeps expired and deleted bins as tombstones during the grace period', async () => {
    const ctx = await createTestApp();
    const gone = await createBin(ctx.app);
    const expiring = await createBin(ctx.app, { ttlSeconds: 60 });
    await ctx.app.inject({
      method: 'DELETE',
      url: `/api/v1/bins/${gone.bin.id}`,
      headers: gone.auth,
    });
    ctx.clock.now = new Date(ctx.clock.now.getTime() + 120_000);

    expect(await runCleanup(ctx.store, ctx.clock.now, undefined, 3600)).toBe(0);
    const deleted = await ctx.app.inject({
      method: 'GET',
      url: `/api/v1/bins/${gone.bin.id}`,
      headers: gone.auth,
    });
    expect(deleted.json()).toMatchObject({ error: { code: 'BIN_DELETED' } });
    const expired = await ctx.app.inject({
      method: 'GET',
      url: `/api/v1/bins/${expiring.bin.id}`,
      headers: expiring.auth,
    });
    expect(expired.json()).toMatchObject({ error: { code: 'BIN_EXPIRED' } });

    const afterGrace = new Date(ctx.clock.now.getTime() + 3600_000);
    expect(await runCleanup(ctx.store, afterGrace, undefined, 3600)).toBe(2);
    await ctx.app.close();
  });

  it('cleanup swallows and logs store failures instead of crashing', async () => {
    const ctx = await createTestApp();
    const errors: object[] = [];
    const failing = {
      ...ctx.store,
      deleteExpired: () => Promise.reject(new Error('db down')),
    };
    const removed = await runCleanup(failing, ctx.clock.now, {
      info: () => undefined,
      error: (obj) => void errors.push(obj),
    });
    expect(removed).toBe(0);
    expect(errors).toEqual([{ err: 'db down' }]);
    await ctx.app.close();
  });

  it('the scheduler runs immediately and can be stopped', async () => {
    const ctx = await createTestApp();
    const { bin } = await createBin(ctx.app, { ttlSeconds: 60 });
    const stop = startRetentionCleanup(
      ctx.store,
      3600,
      () => new Date(ctx.clock.now.getTime() + 120_000),
    );
    await new Promise((r) => setTimeout(r, 200));
    stop();
    expect(await ctx.store.getBin(bin.id)).toBeNull();
    await ctx.app.close();
  });

  it('serves a bin created before the restart through the capture URL', async () => {
    const first = await createTestApp();
    const res = await first.app.inject({ method: 'POST', url: '/api/v1/bins' });
    const bin = res.json<CreateBinResponse>();
    await first.app.close();
    const second = await buildApp({
      config: testConfig(),
      store: first.store,
      clock: () => first.clock.now,
    });
    expect((await second.inject({ method: 'GET', url: `/b/${bin.id}` })).statusCode).toBe(200);
    await second.close();
  });
});
