import { afterEach, describe, expect, it } from 'vitest';
import { createBin, createTestApp, type TestContext } from './helpers';

let ctx: TestContext;
afterEach(() => ctx.app.close());

describe('rate limiting', () => {
  it('limits captures per bin with a 429 and Retry-After, without touching other bins', async () => {
    ctx = await createTestApp({ RATE_LIMIT_MAX_REQUESTS: '3' });
    const a = await createBin(ctx.app);
    const b = await createBin(ctx.app);
    const statuses: number[] = [];
    for (let i = 0; i < 5; i++) {
      statuses.push((await ctx.app.inject({ method: 'POST', url: `/b/${a.bin.id}` })).statusCode);
    }
    expect(statuses).toEqual([200, 200, 200, 429, 429]);

    const limited = await ctx.app.inject({ method: 'POST', url: `/b/${a.bin.id}` });
    expect(limited.json().error.code).toBe('RATE_LIMITED');
    expect(Number(limited.headers['retry-after'])).toBeGreaterThan(0);
    expect(limited.headers['access-control-allow-origin']).toBe('*');
    expect(await ctx.store.countRequests(a.bin.id)).toBe(3);

    expect((await ctx.app.inject({ method: 'POST', url: `/b/${b.bin.id}` })).statusCode).toBe(200);
  });

  it('limits captures per source IP across bins, which also throttles bin-id scanning', async () => {
    ctx = await createTestApp({ RATE_LIMIT_IP_MAX_REQUESTS: '4' });
    const results: number[] = [];
    for (let i = 0; i < 6; i++) {
      results.push((await ctx.app.inject({ method: 'GET', url: `/b/bin_guess${i}` })).statusCode);
    }
    expect(results).toEqual([404, 404, 404, 404, 429, 429]);
  });

  it('limits bin creation per IP', async () => {
    ctx = await createTestApp({ RATE_LIMIT_BIN_CREATE_MAX: '2' });
    const statuses = [];
    for (let i = 0; i < 3; i++) {
      statuses.push((await ctx.app.inject({ method: 'POST', url: '/api/v1/bins' })).statusCode);
    }
    expect(statuses).toEqual([201, 201, 429]);
  });

  it('limits management calls per IP and keeps CORS headers on the 429', async () => {
    ctx = await createTestApp({ RATE_LIMIT_MANAGEMENT_MAX: '3' });
    const origin = 'http://web.test';
    const statuses: number[] = [];
    let last;
    for (let i = 0; i < 4; i++) {
      last = await ctx.app.inject({
        method: 'GET',
        url: '/api/v1/bins/bin_x',
        headers: { origin },
      });
      statuses.push(last.statusCode);
    }
    expect(statuses).toEqual([401, 401, 401, 429]);
    expect(last?.headers['access-control-allow-origin']).toBe(origin);
    expect(last?.headers['access-control-expose-headers']).toBe('retry-after');
  });

  it('starts a new window once the previous one has passed', async () => {
    ctx = await createTestApp({ RATE_LIMIT_MAX_REQUESTS: '1', RATE_LIMIT_WINDOW_SECONDS: '60' });
    const { bin } = await createBin(ctx.app);
    expect((await ctx.app.inject({ method: 'POST', url: `/b/${bin.id}` })).statusCode).toBe(200);
    expect((await ctx.app.inject({ method: 'POST', url: `/b/${bin.id}` })).statusCode).toBe(429);
    ctx.clock.now = new Date(ctx.clock.now.getTime() + 61_000);
    expect((await ctx.app.inject({ method: 'POST', url: `/b/${bin.id}` })).statusCode).toBe(200);
  });

  it('never rate limits the health endpoint and can be disabled', async () => {
    ctx = await createTestApp({ RATE_LIMIT_ENABLED: 'false', RATE_LIMIT_MAX_REQUESTS: '1' });
    const { bin } = await createBin(ctx.app);
    for (let i = 0; i < 5; i++) {
      expect((await ctx.app.inject({ method: 'POST', url: `/b/${bin.id}` })).statusCode).toBe(200);
    }
    await ctx.app.close();
    ctx = await createTestApp({ RATE_LIMIT_IP_MAX_REQUESTS: '1', RATE_LIMIT_MANAGEMENT_MAX: '1' });
    for (let i = 0; i < 5; i++) {
      expect((await ctx.app.inject({ method: 'GET', url: '/health' })).statusCode).toBe(200);
    }
  });

  it('does not trust X-Forwarded-For unless TRUST_PROXY is enabled', async () => {
    ctx = await createTestApp({ RATE_LIMIT_IP_MAX_REQUESTS: '2' });
    const codes = [];
    for (let i = 0; i < 3; i++) {
      codes.push(
        (
          await ctx.app.inject({
            method: 'GET',
            url: '/b/bin_x',
            headers: { 'x-forwarded-for': `9.9.9.${i}` },
          })
        ).statusCode,
      );
    }
    expect(codes).toEqual([404, 404, 429]);
    await ctx.app.close();

    ctx = await createTestApp({ RATE_LIMIT_IP_MAX_REQUESTS: '2', TRUST_PROXY: 'true' });
    const trusted = [];
    for (let i = 0; i < 3; i++) {
      trusted.push(
        (
          await ctx.app.inject({
            method: 'GET',
            url: '/b/bin_x',
            headers: { 'x-forwarded-for': `9.9.9.${i}` },
          })
        ).statusCode,
      );
    }
    expect(trusted).toEqual([404, 404, 404]);
  });
});
