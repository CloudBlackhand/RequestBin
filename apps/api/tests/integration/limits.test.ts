import { afterEach, describe, expect, it } from 'vitest';
import { createBin, createTestApp, type TestContext } from './helpers';

let ctx: TestContext;
afterEach(() => ctx.app.close());

describe('limits', () => {
  it('rejects oversized bodies with 413 and does not store them', async () => {
    ctx = await createTestApp({ MAX_REQUEST_BODY_BYTES: '100' });
    const { bin } = await createBin(ctx.app);
    const res = await ctx.app.inject({
      method: 'POST',
      url: `/b/${bin.id}`,
      headers: { 'content-type': 'text/plain' },
      payload: 'x'.repeat(101),
    });
    expect(res.statusCode).toBe(413);
    expect(res.json().error.code).toBe('PAYLOAD_TOO_LARGE');
    expect(await ctx.store.countRequests(bin.id)).toBe(0);
  });

  it('accepts a body exactly at the limit', async () => {
    ctx = await createTestApp({ MAX_REQUEST_BODY_BYTES: '100' });
    const { bin } = await createBin(ctx.app);
    const res = await ctx.app.inject({
      method: 'POST',
      url: `/b/${bin.id}`,
      payload: 'x'.repeat(100),
    });
    expect(res.statusCode).toBe(200);
  });

  it('rejects requests with too many headers', async () => {
    ctx = await createTestApp({ MAX_HEADER_COUNT: '5' });
    const { bin } = await createBin(ctx.app);
    const headers = Object.fromEntries(Array.from({ length: 10 }, (_, i) => [`x-h-${i}`, 'v']));
    const res = await ctx.app.inject({ method: 'GET', url: `/b/${bin.id}`, headers });
    expect(res.statusCode).toBe(431);
    expect(res.json().error.code).toBe('HEADERS_TOO_LARGE');
  });

  it('adds hardening headers to responses', async () => {
    ctx = await createTestApp();
    const res = await ctx.app.inject({ method: 'GET', url: '/health' });
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['cache-control']).toBe('no-store');
  });
});

describe('retained bytes cap', () => {
  it('drops the oldest requests when a bin exceeds MAX_BIN_BYTES', async () => {
    ctx = await createTestApp({ MAX_REQUEST_BODY_BYTES: '100', MAX_BIN_BYTES: '250' });
    const { bin } = await createBin(ctx.app);
    for (let i = 0; i < 4; i++) {
      const res = await ctx.app.inject({
        method: 'POST',
        url: `/b/${bin.id}`,
        payload: 'x'.repeat(100),
      });
      expect(res.statusCode).toBe(200);
    }
    expect(await ctx.store.countRequests(bin.id)).toBe(2);
  });
});
