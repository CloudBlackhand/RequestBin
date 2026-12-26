import net from 'node:net';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createBin, createTestApp, type TestContext } from './helpers';

let ctx: TestContext;
beforeEach(async () => {
  ctx = await createTestApp({ MAX_REQUEST_BODY_BYTES: '100' });
});
afterEach(() => ctx.app.close());

const post = (binId: string, payload: string, headers: Record<string, string> = {}) =>
  ctx.app.inject({ method: 'POST', url: `/b/${binId}`, payload, headers });

const big = 'x'.repeat(5000);

describe('capture rejects before reading the body', () => {
  it('answers an unknown bin with 404 even when the body is over the limit', async () => {
    const res = await post('bin_does_not_exist', big);
    expect(res.statusCode).toBe(404);
    expect(res.json()).toMatchObject({ error: { code: 'BIN_NOT_FOUND' } });
  });

  it('answers an expired bin with 410 even when the body is over the limit', async () => {
    const { bin } = await createBin(ctx.app, { ttlSeconds: 60 });
    ctx.clock.now = new Date(ctx.clock.now.getTime() + 120_000);
    const res = await post(bin.id, big);
    expect(res.statusCode).toBe(410);
    expect(res.json()).toMatchObject({ error: { code: 'BIN_EXPIRED' } });
  });

  it('still rejects an oversized body for a bin that exists', async () => {
    const { bin } = await createBin(ctx.app);
    const res = await post(bin.id, big);
    expect(res.statusCode).toBe(413);
    expect(res.json()).toMatchObject({ error: { code: 'PAYLOAD_TOO_LARGE' } });
  });

  it('tells a sender that is uploading to a missing bin to hang up', async () => {
    const withBody = await post('bin_does_not_exist', big);
    expect(withBody.headers.connection).toBe('close');

    const withoutBody = await ctx.app.inject({ method: 'GET', url: '/b/bin_does_not_exist' });
    expect(withoutBody.statusCode).toBe(404);
    expect(withoutBody.headers.connection).not.toBe('close');
  });

  it('keeps answering with CORS headers so browsers can read the error', async () => {
    const res = await post('bin_does_not_exist', big);
    expect(res.headers['access-control-allow-origin']).toBe('*');
  });

  it('still checks the header count first', async () => {
    const { bin } = await createBin(ctx.app);
    const many = Object.fromEntries(Array.from({ length: 150 }, (_, i) => [`x-h-${i}`, '1']));
    const res = await post(bin.id, 'x', many);
    expect(res.statusCode).toBe(431);
  });

  it('counts a rejected request against the rate limits', async () => {
    const limited = await createTestApp({ RATE_LIMIT_IP_MAX_REQUESTS: '2' });
    const hit = () =>
      limited.app.inject({ method: 'POST', url: '/b/bin_does_not_exist', payload: big });
    expect((await hit()).statusCode).toBe(404);
    expect((await hit()).statusCode).toBe(404);
    expect((await hit()).statusCode).toBe(429);
    await limited.app.close();
  });
});

describe('capture over a real connection', () => {
  it('answers 404 and hangs up without waiting for the rest of an upload to a missing bin', async () => {
    await ctx.app.listen({ port: 0, host: '127.0.0.1' });
    const port = (ctx.app.server.address() as net.AddressInfo).port;
    const started = Date.now();
    const { received, closedAfterMs } = await new Promise<{
      received: string;
      closedAfterMs: number;
    }>((resolve) => {
      const socket = net.connect(port, '127.0.0.1');
      let received = '';
      socket.on('data', (d) => (received += d.toString()));
      socket.on('error', () => undefined);
      socket.on('close', () => resolve({ received, closedAfterMs: Date.now() - started }));
      socket.on('connect', () => {
        // Announces 50 MB, sends a few bytes, and would never finish.
        socket.write(
          'POST /b/bin_does_not_exist HTTP/1.1\r\nHost: x\r\nContent-Length: 50000000\r\n\r\nabc',
        );
      });
      setTimeout(() => socket.destroy(), 5000);
    });
    expect(received).toContain('404');
    expect(received.toLowerCase()).toContain('connection: close');
    expect(closedAfterMs).toBeLessThan(2000);
  }, 15_000);
});
