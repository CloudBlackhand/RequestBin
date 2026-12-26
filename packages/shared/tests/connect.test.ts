import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openEventStream, StreamConnectError } from '../src';

let server: http.Server;
let url: string;
let behaviour: 'silent' | 'answer' = 'silent';

beforeEach(async () => {
  behaviour = 'silent';
  server = http.createServer((_req, res) => {
    if (behaviour === 'answer')
      res.writeHead(200, { 'content-type': 'text/event-stream' }).end('ok');
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
});

afterEach(async () => {
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
});

describe('openEventStream', () => {
  it('gives up when the server accepts the connection but never answers', async () => {
    const started = Date.now();
    await expect(
      openEventStream(url, {}, new AbortController().signal, 150),
    ).rejects.toBeInstanceOf(StreamConnectError);
    expect(Date.now() - started).toBeLessThan(2000);
  });

  it('returns the response once the headers arrive, and the timer is gone afterwards', async () => {
    behaviour = 'answer';
    const res = await openEventStream(url, {}, new AbortController().signal, 150);
    expect(res.status).toBe(200);
    await new Promise((r) => setTimeout(r, 300));
    expect(await res.text()).toBe('ok');
  });

  it('reports a caller abort as an abort, not as a connect timeout', async () => {
    const abort = new AbortController();
    const pending = openEventStream(url, {}, abort.signal, 5000);
    setTimeout(() => abort.abort(), 50);
    const error = await pending.catch((e: unknown) => e);
    expect(error).not.toBeInstanceOf(StreamConnectError);
    expect((error as Error).name).toBe('AbortError');
  });

  it('passes network errors through untouched', async () => {
    await new Promise((resolve) => server.close(resolve));
    const error = await openEventStream(url, {}, new AbortController().signal, 1000).catch(
      (e: unknown) => e,
    );
    expect(error).not.toBeInstanceOf(StreamConnectError);
    expect(error).toBeInstanceOf(TypeError);
  });
});
