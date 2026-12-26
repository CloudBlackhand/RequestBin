import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { pumpEventStream, StreamIdleError, toStreamEvent, type StreamEvent } from '../src';

const enc = new TextEncoder();

/** A stream the test feeds by hand, like a socket. */
function controlledStream() {
  let controller!: ReadableStreamDefaultController<Uint8Array>;
  const body = new ReadableStream<Uint8Array>({
    start(c) {
      controller = c;
    },
  });
  return {
    body,
    push: (text: string) => controller.enqueue(enc.encode(text)),
    end: () => controller.close(),
  };
}

const ready = (heartbeatSeconds?: number) =>
  `event: ready\ndata: ${JSON.stringify({ binId: 'bin_x', heartbeatSeconds })}\n\n`;

describe('toStreamEvent ready', () => {
  it('carries the heartbeat interval when the server sends it', () => {
    expect(toStreamEvent({ event: 'ready', data: '{"binId":"b","heartbeatSeconds":20}' })).toEqual({
      type: 'ready',
      heartbeatSeconds: 20,
    });
  });

  it('still accepts a ready event without one', () => {
    expect(toStreamEvent({ event: 'ready', data: '{"binId":"b"}' })).toEqual({ type: 'ready' });
    expect(toStreamEvent({ event: 'ready', data: '' })).toEqual({ type: 'ready' });
    expect(toStreamEvent({ event: 'ready', data: '{"heartbeatSeconds":"soon"}' })).toEqual({
      type: 'ready',
    });
  });
});

describe('pumpEventStream', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('delivers events split across chunks and resolves when the stream ends', async () => {
    const s = controlledStream();
    const events: StreamEvent[] = [];
    const done = pumpEventStream(s.body, (e) => events.push(e), new AbortController().signal);
    s.push('event: ready\nda');
    s.push('ta: {}\n\nevent: cleared\ndata: {}\n\n: ping\n\n');
    s.end();
    await done;
    expect(events).toEqual([{ type: 'ready' }, { type: 'cleared' }]);
  });

  it('stops when aborted from inside the callback instead of hanging', async () => {
    const s = controlledStream();
    const abort = new AbortController();
    const done = pumpEventStream(s.body, () => abort.abort(), abort.signal);
    s.push(ready());
    await expect(done).resolves.toBeUndefined();
  });

  it('stops when aborted while waiting for data', async () => {
    const s = controlledStream();
    const abort = new AbortController();
    const done = pumpEventStream(s.body, () => undefined, abort.signal);
    await vi.advanceTimersByTimeAsync(10);
    abort.abort();
    await expect(done).resolves.toBeUndefined();
  });

  it('fails with StreamIdleError when nothing arrives for too long', async () => {
    const s = controlledStream();
    const done = pumpEventStream(s.body, () => undefined, new AbortController().signal, {
      idleMs: 1000,
    });
    const caught = done.catch((e: unknown) => e);
    await vi.advanceTimersByTimeAsync(1001);
    expect(await caught).toBeInstanceOf(StreamIdleError);
  });

  it('counts pings as activity', async () => {
    const s = controlledStream();
    const done = pumpEventStream(s.body, () => undefined, new AbortController().signal, {
      idleMs: 1000,
    });
    const caught = done.catch((e: unknown) => e);
    for (let i = 0; i < 5; i++) {
      await vi.advanceTimersByTimeAsync(800);
      s.push(': ping\n\n');
    }
    s.end();
    expect(await caught).toBeUndefined();
  });

  it('adapts the idle limit to the heartbeat the server announces', async () => {
    const s = controlledStream();
    const done = pumpEventStream(s.body, () => undefined, new AbortController().signal, {
      idleMs: 60_000,
    });
    const caught = done.catch((e: unknown) => e);
    s.push(ready(2));
    await vi.advanceTimersByTimeAsync(5_000);
    expect(await Promise.race([caught, Promise.resolve('pending')])).toBe('pending');
    await vi.advanceTimersByTimeAsync(2_000);
    expect(await caught).toBeInstanceOf(StreamIdleError);
  });

  it('surfaces an error thrown by the callback', async () => {
    const s = controlledStream();
    const done = pumpEventStream(
      s.body,
      () => {
        throw new Error('handler failed');
      },
      new AbortController().signal,
    );
    const caught = done.catch((e: unknown) => e);
    s.push(ready());
    expect(((await caught) as Error).message).toBe('handler failed');
  });
});
