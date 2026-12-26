import { describe, expect, it, vi } from 'vitest';
import { createSseWriter, type SseSink } from '../../src/modules/realtime/sse-writer';

/** A sink whose queue only drains when the test says so, like a socket to a client that stopped reading. */
function sink() {
  let queued = 0;
  const chunks: string[] = [];
  const destroy = vi.fn();
  const s: SseSink = {
    write(chunk) {
      chunks.push(chunk);
      queued += Buffer.byteLength(chunk);
      return queued < 16_384;
    },
    get writableLength() {
      return queued;
    },
    destroy,
  };
  return { s, chunks, destroy, drain: () => (queued = 0) };
}

describe('createSseWriter', () => {
  it('formats events, comments and the retry hint as SSE', () => {
    const { s, chunks } = sink();
    const w = createSseWriter(s, 1_000_000, vi.fn());
    w.retry(3000);
    w.event('request', { id: 'req_1' });
    w.comment('ping');
    expect(chunks).toEqual([
      'retry: 3000\n\n',
      'event: request\ndata: {"id":"req_1"}\n\n',
      ': ping\n\n',
    ]);
  });

  it('keeps writing while the client keeps up', () => {
    const { s, chunks, destroy, drain } = sink();
    const onOverflow = vi.fn();
    const w = createSseWriter(s, 200, onOverflow);
    for (let i = 0; i < 50; i++) {
      w.event('request', { n: i });
      drain();
    }
    expect(chunks).toHaveLength(50);
    expect(onOverflow).not.toHaveBeenCalled();
    expect(destroy).not.toHaveBeenCalled();
  });

  it('drops a client whose backlog passes the limit, once, and stops writing', () => {
    const { s, chunks, destroy } = sink();
    const onOverflow = vi.fn();
    const w = createSseWriter(s, 100, onOverflow);
    for (let i = 0; i < 20; i++) w.event('request', { padding: 'x'.repeat(30), n: i });
    expect(onOverflow).toHaveBeenCalledTimes(1);
    expect(destroy).toHaveBeenCalledTimes(1);
    const written = chunks.length;
    w.event('request', { n: 99 });
    w.comment('ping');
    expect(chunks).toHaveLength(written);
    expect(written).toBeLessThan(20);
  });

  it('counts pings too, since a stalled client must not survive on heartbeats', () => {
    const { s, destroy } = sink();
    const w = createSseWriter(s, 50, vi.fn());
    for (let i = 0; i < 20; i++) w.comment('ping');
    expect(destroy).toHaveBeenCalled();
  });

  it('can be closed from outside without calling overflow', () => {
    const { s, chunks } = sink();
    const onOverflow = vi.fn();
    const w = createSseWriter(s, 1_000_000, onOverflow);
    w.close();
    w.event('request', {});
    expect(chunks).toEqual([]);
    expect(onOverflow).not.toHaveBeenCalled();
  });
});
