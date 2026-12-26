import net from 'node:net';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createBin, createTestApp, type TestContext } from './helpers';

let ctx: TestContext;
let port: number;

beforeEach(async () => {
  ctx = await createTestApp({ REQUEST_TIMEOUT_SECONDS: '1' });
  await ctx.app.listen({ port: 0, host: '127.0.0.1' });
  port = (ctx.app.server.address() as net.AddressInfo).port;
});
afterEach(() => ctx.app.close());

/** Opens a socket, writes `chunks` and records what the server does, until it closes or `ms` pass. */
function talk(chunks: string[], ms: number): Promise<{ received: string; closed: boolean }> {
  return new Promise((resolve) => {
    const socket = net.connect(port, '127.0.0.1');
    let received = '';
    let closed = false;
    socket.on('data', (d) => (received += d.toString()));
    socket.on('close', () => (closed = true));
    socket.on('error', () => undefined);
    socket.on('connect', () => chunks.forEach((c) => socket.write(c)));
    setTimeout(() => {
      socket.destroy();
      resolve({ received, closed });
    }, ms);
  });
}

describe('request timeout', () => {
  it('cuts off a client that announces a body and never finishes sending it', async () => {
    const { bin } = await createBin(ctx.app);
    const result = await talk(
      [`POST /b/${bin.id} HTTP/1.1\r\nHost: x\r\nContent-Length: 1000\r\n\r\n`, 'only a little'],
      6000,
    );
    expect(result.received).toContain('408');
    expect(result.closed).toBe(true);
  }, 15_000);

  it('does not cut off a client that finishes in time', async () => {
    const { bin } = await createBin(ctx.app);
    const result = await talk(
      [
        `POST /b/${bin.id} HTTP/1.1\r\nHost: x\r\nContent-Length: 5\r\nConnection: close\r\n\r\nhello`,
      ],
      800,
    );
    expect(result.received).toContain('200 OK');
    expect(result.received).not.toContain('408');
  });

  it('does not apply to the long-lived event stream', async () => {
    const { bin, auth } = await createBin(ctx.app);
    const res = await fetch(`http://127.0.0.1:${port}/api/v1/bins/${bin.id}/events`, {
      headers: auth,
    });
    const reader = res.body!.getReader();
    await reader.read();
    await new Promise((r) => setTimeout(r, 3500));
    const read = await Promise.race([
      reader.read().then((r) => (r.done ? 'closed' : 'alive')),
      new Promise<string>((r) => setTimeout(() => r('alive'), 1500)),
    ]);
    expect(read).toBe('alive');
    await reader.cancel();
  }, 15_000);
});
