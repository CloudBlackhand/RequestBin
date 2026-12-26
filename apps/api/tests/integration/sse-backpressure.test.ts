import net from 'node:net';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createBin, createTestApp, type TestContext } from './helpers';

let ctx: TestContext;
let port: number;

beforeEach(async () => {
  ctx = await createTestApp({
    SSE_MAX_BUFFERED_BYTES: '262144',
    SSE_HEARTBEAT_SECONDS: '1',
    RATE_LIMIT_ENABLED: 'false',
  });
  await ctx.app.listen({ port: 0, host: '127.0.0.1' });
  port = (ctx.app.server.address() as net.AddressInfo).port;
});
afterEach(() => ctx.app.close());

function openRawStream(binId: string, token: string) {
  const socket = net.connect(port, '127.0.0.1');
  const state = { closed: false, bytes: 0 };
  socket.on('data', (d) => (state.bytes += d.length));
  socket.on('close', () => (state.closed = true));
  socket.on('error', () => undefined);
  socket.on('connect', () =>
    socket.write(
      `GET /api/v1/bins/${binId}/events HTTP/1.1\r\nHost: x\r\nAuthorization: Bearer ${token}\r\n\r\n`,
    ),
  );
  return { socket, state };
}

async function until(probe: () => boolean, ms: number) {
  const deadline = Date.now() + ms;
  while (!probe() && Date.now() < deadline) await new Promise((r) => setTimeout(r, 25));
  return probe();
}

describe('event stream backpressure', () => {
  it('disconnects a client that stops reading instead of queueing events for it', async () => {
    const {
      bin,
      bin: { managementToken },
    } = await createBin(ctx.app);
    const stalled = openRawStream(bin.id, managementToken);
    expect(await until(() => stalled.state.bytes > 0, 5000)).toBe(true);
    stalled.socket.pause();

    // About 8 KB per event: far more than the socket buffers plus the 256 KB allowance.
    const path = 'a'.repeat(8000);
    for (let i = 0; i < 1500; i++) {
      await ctx.app.inject({ method: 'POST', url: `/b/${bin.id}/${path}` });
    }

    stalled.socket.resume();
    expect(await until(() => stalled.state.closed, 10_000)).toBe(true);
  }, 60_000);

  it('keeps serving a client that reads normally', async () => {
    const { bin } = await createBin(ctx.app);
    const healthy = openRawStream(bin.id, bin.managementToken);
    expect(await until(() => healthy.state.bytes > 0, 5000)).toBe(true);

    const path = 'a'.repeat(8000);
    for (let i = 0; i < 200; i++) {
      await ctx.app.inject({ method: 'POST', url: `/b/${bin.id}/${path}` });
      // The client lives in this process, so let the event loop reach its socket like a real reader would.
      await new Promise((resolve) => setImmediate(resolve));
    }
    await new Promise((r) => setTimeout(r, 500));
    expect(healthy.state.closed).toBe(false);
    expect(healthy.state.bytes).toBeGreaterThan(200 * 8000);
    healthy.socket.destroy();
  }, 60_000);
});
