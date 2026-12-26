import type { RequestSummary } from '@requestbin/shared';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createBin, createTestApp, type TestContext } from './helpers';

let ctx: TestContext;
let baseUrl: string;

beforeEach(async () => {
  ctx = await createTestApp({ SSE_HEARTBEAT_SECONDS: '1' });
  baseUrl = await ctx.app.listen({ port: 0, host: '127.0.0.1' });
});
afterEach(() => ctx.app.close());

interface SseEvent {
  event: string;
  data: unknown;
}

async function openStream(binId: string, headers: Record<string, string>) {
  const abort = new AbortController();
  const res = await fetch(`${baseUrl}/api/v1/bins/${binId}/events`, {
    headers,
    signal: abort.signal,
  });
  const reader = res.body?.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  const events: SseEvent[] = [];

  async function next(): Promise<SseEvent> {
    for (;;) {
      const sep = buffer.indexOf('\n\n');
      if (sep !== -1) {
        const block = buffer.slice(0, sep);
        buffer = buffer.slice(sep + 2);
        const event = /^event: (.+)$/m.exec(block)?.[1];
        const data = /^data: (.+)$/m.exec(block)?.[1];
        if (!event) continue;
        const parsed = { event, data: data ? (JSON.parse(data) as unknown) : null };
        events.push(parsed);
        return parsed;
      }
      const chunk = await Promise.race([
        reader!.read(),
        new Promise<never>((_, rej) => setTimeout(() => rej(new Error('SSE timeout')), 5000)),
      ]);
      if (chunk.done) throw new Error('stream ended');
      buffer += decoder.decode(chunk.value, { stream: true });
    }
  }
  return { res, next, close: () => abort.abort(), events };
}

describe('realtime stream', () => {
  it('requires the management token', async () => {
    const { bin } = await createBin(ctx.app);
    const res = await fetch(`${baseUrl}/api/v1/bins/${bin.id}/events`);
    expect(res.status).toBe(401);
    await res.body?.cancel();
  });

  it('announces readiness, then pushes captured requests as they arrive', async () => {
    const { bin, auth } = await createBin(ctx.app);
    const stream = await openStream(bin.id, auth);
    expect(stream.res.headers.get('content-type')).toContain('text/event-stream');
    const readyEvent = await stream.next();
    expect(readyEvent.event).toBe('ready');
    expect(readyEvent.data).toEqual({ binId: bin.id, heartbeatSeconds: 1 });

    await fetch(`${baseUrl}/b/${bin.id}?x=1`, { method: 'POST', body: 'hello' });
    const evt = await stream.next();
    expect(evt.event).toBe('request');
    expect(evt.data).toMatchObject({
      method: 'POST',
      sizeBytes: 5,
    } satisfies Partial<RequestSummary>);
    stream.close();
  });

  it('does not leak events across bins', async () => {
    const a = await createBin(ctx.app);
    const b = await createBin(ctx.app);
    const stream = await openStream(a.bin.id, a.auth);
    await stream.next();
    await fetch(`${baseUrl}/b/${b.bin.id}`, { method: 'POST' });
    await fetch(`${baseUrl}/b/${a.bin.id}`, { method: 'PUT' });
    const evt = await stream.next();
    expect(evt.data).toMatchObject({ method: 'PUT' });
    stream.close();
  });

  it('notifies on clear and closes on delete', async () => {
    const { bin, auth } = await createBin(ctx.app);
    const stream = await openStream(bin.id, auth);
    await stream.next();
    await fetch(`${baseUrl}/api/v1/bins/${bin.id}/requests`, { method: 'DELETE', headers: auth });
    expect((await stream.next()).event).toBe('cleared');
    await fetch(`${baseUrl}/api/v1/bins/${bin.id}`, { method: 'DELETE', headers: auth });
    expect((await stream.next()).event).toBe('deleted');
    await expect(stream.next()).rejects.toThrow('stream ended');
  });

  it('closes the stream with an expired event once the bin expires', async () => {
    const { bin, auth } = await createBin(ctx.app, { ttlSeconds: 60 });
    const stream = await openStream(bin.id, auth);
    await stream.next();
    ctx.clock.now = new Date(ctx.clock.now.getTime() + 61_000);
    expect((await stream.next()).event).toBe('expired');
  });

  it('removes the subscription when the client disconnects', async () => {
    const { bin, auth } = await createBin(ctx.app);
    const stream = await openStream(bin.id, auth);
    await stream.next();
    stream.close();
    await new Promise((r) => setTimeout(r, 100));
    const res = await fetch(`${baseUrl}/b/${bin.id}`, { method: 'POST' });
    expect(res.status).toBe(200);
  });
});

describe('CORS for the management API', () => {
  it('allows only the configured dashboard origin', async () => {
    const ok = await ctx.app.inject({
      method: 'GET',
      url: '/health',
      headers: { origin: 'http://web.test' },
    });
    const { bin, auth } = await createBin(ctx.app);
    const allowed = await ctx.app.inject({
      method: 'GET',
      url: `/api/v1/bins/${bin.id}`,
      headers: { ...auth, origin: 'http://web.test' },
    });
    const denied = await ctx.app.inject({
      method: 'GET',
      url: `/api/v1/bins/${bin.id}`,
      headers: { ...auth, origin: 'http://evil.test' },
    });
    expect(ok.headers['access-control-allow-origin']).toBeUndefined();
    expect(allowed.headers['access-control-allow-origin']).toBe('http://web.test');
    expect(denied.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('answers preflight requests for the dashboard origin', async () => {
    const res = await ctx.app.inject({
      method: 'OPTIONS',
      url: '/api/v1/bins',
      headers: { origin: 'http://web.test', 'access-control-request-method': 'POST' },
    });
    expect(res.statusCode).toBe(204);
    expect(res.headers['access-control-allow-origin']).toBe('http://web.test');
    expect(res.headers['access-control-allow-headers']).toContain('authorization');
  });

  it('never sends wildcard origins or credentials on management routes', async () => {
    const res = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/bins',
      headers: { origin: 'http://web.test' },
    });
    expect(res.headers['access-control-allow-origin']).not.toBe('*');
    expect(res.headers['access-control-allow-credentials']).toBeUndefined();
  });
});
