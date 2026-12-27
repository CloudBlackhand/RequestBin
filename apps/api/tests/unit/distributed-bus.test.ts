import type { RequestSummary } from '@requestbin/shared';
import { describe, expect, it, vi } from 'vitest';
import { linkBus } from '../../src/modules/realtime/distributed-bus';
import { EventBus, type BinEvent } from '../../src/modules/realtime/events';
import { hub } from '../integration/notify-hub';

const summary = (id: string): RequestSummary => ({
  id,
  method: 'POST',
  path: '/b/bin_1/x',
  contentType: null,
  sizeBytes: 3,
  receivedAt: '2026-12-24T18:00:00.000Z',
});

const settle = () => new Promise((r) => setTimeout(r, 20));

async function instance(
  h: ReturnType<typeof hub>,
  id: string,
  summaries: Record<string, RequestSummary | null> = {},
  extra: Partial<Parameters<typeof linkBus>[2]> = {},
) {
  const bus = new EventBus();
  const resolveSummary = vi.fn(
    async (_bin: string, requestId: string) => summaries[requestId] ?? null,
  );
  const onError = vi.fn();
  const stop = await linkBus(bus, h.channel(), {
    instanceId: id,
    resolveSummary,
    onError,
    ...extra,
  });
  const seen: BinEvent[] = [];
  bus.subscribe('bin_1', (e) => seen.push(e));
  return { bus, seen, resolveSummary, onError, stop };
}

describe('linkBus', () => {
  it('delivers a request captured on one instance to a subscriber on another', async () => {
    const h = hub();
    const a = await instance(h, 'a');
    const b = await instance(h, 'b', { req_1: summary('req_1') });

    a.bus.publish('bin_1', { type: 'request', request: summary('req_1') });
    await settle();

    expect(a.seen).toEqual([{ type: 'request', request: summary('req_1') }]);
    expect(b.seen).toEqual([{ type: 'request', request: summary('req_1') }]);
  });

  it('never delivers an event twice to the instance that produced it', async () => {
    const h = hub();
    const a = await instance(h, 'a', { req_1: summary('req_1') });
    a.bus.publish('bin_1', { type: 'request', request: summary('req_1') });
    await settle();
    expect(a.seen).toHaveLength(1);
    expect(a.resolveSummary).not.toHaveBeenCalled();
  });

  it('carries only a reference, so a request of any size fits a NOTIFY payload', async () => {
    const h = hub();
    const a = await instance(h, 'a');
    await instance(h, 'b');
    const huge = { ...summary('req_1'), path: '/b/bin_1/' + 'x'.repeat(20_000) };
    a.bus.publish('bin_1', { type: 'request', request: huge });
    await settle();
    expect(h.sent).toHaveLength(1);
    expect(Buffer.byteLength(h.sent[0]!)).toBeLessThan(500);
  });

  it('relays cleared and deleted without touching the database', async () => {
    const h = hub();
    const a = await instance(h, 'a');
    const b = await instance(h, 'b');
    a.bus.publish('bin_1', { type: 'cleared' });
    a.bus.publish('bin_1', { type: 'deleted' });
    await settle();
    expect(b.seen).toEqual([{ type: 'cleared' }, { type: 'deleted' }]);
    expect(b.resolveSummary).not.toHaveBeenCalled();
  });

  it('does not read the database for a bin nobody here is watching', async () => {
    const h = hub();
    const a = await instance(h, 'a');
    const b = await instance(h, 'b', { req_1: summary('req_1') });
    a.bus.publish('bin_other', { type: 'request', request: summary('req_1') });
    await settle();
    expect(b.resolveSummary).not.toHaveBeenCalled();
    expect(b.seen).toEqual([]);
  });

  it('skips a request that is already gone by the time it is read', async () => {
    const h = hub();
    const a = await instance(h, 'a');
    const b = await instance(h, 'b', { req_1: null });
    a.bus.publish('bin_1', { type: 'request', request: summary('req_1') });
    await settle();
    expect(b.seen).toEqual([]);
    expect(b.onError).not.toHaveBeenCalled();
  });

  it('keeps the order of events even when reading a summary is slow', async () => {
    const h = hub();
    const a = await instance(h, 'a');
    const bus = new EventBus();
    const seen: string[] = [];
    bus.subscribe('bin_1', (e) => seen.push(e.type === 'request' ? e.request.id : e.type));
    await linkBus(bus, h.channel(), {
      instanceId: 'b',
      resolveSummary: async (_b, id) => {
        await new Promise((r) => setTimeout(r, id === 'req_1' ? 60 : 0));
        return summary(id);
      },
    });
    a.bus.publish('bin_1', { type: 'request', request: summary('req_1') });
    a.bus.publish('bin_1', { type: 'request', request: summary('req_2') });
    a.bus.publish('bin_1', { type: 'cleared' });
    await new Promise((r) => setTimeout(r, 200));
    expect(seen).toEqual(['req_1', 'req_2', 'cleared']);
  });

  it('ignores malformed, oversized or unknown messages and keeps working', async () => {
    const h = hub();
    const b = await instance(h, 'b', { req_1: summary('req_1') });
    for (const bad of [
      'not json',
      '{}',
      '[]',
      'null',
      JSON.stringify({ o: 'x', t: 'explode', b: 'bin_1' }),
      JSON.stringify({ o: 'x', t: 'request', b: 'bin_1' }),
      JSON.stringify({ o: 'x', t: 'cleared', b: 5 }),
      JSON.stringify({ o: 'x', t: 'cleared', b: 'b'.repeat(500) }),
      'x'.repeat(10_000),
    ]) {
      h.inject(bad);
    }
    await settle();
    expect(b.seen).toEqual([]);
    h.inject(JSON.stringify({ o: 'x', t: 'cleared', b: 'bin_1' }));
    await settle();
    expect(b.seen).toEqual([{ type: 'cleared' }]);
  });

  it('closes every local stream when the connection was lost, so clients resynchronise', async () => {
    const h = hub();
    const b = await instance(h, 'b');
    const closed = vi.fn();
    b.bus.registerCloser(closed);
    h.dropAll();
    expect(closed).toHaveBeenCalledOnce();
  });

  it('reports a failing publish instead of throwing into capture', async () => {
    const onError = vi.fn();
    const bus = new EventBus();
    const seen: BinEvent[] = [];
    bus.subscribe('bin_1', (e) => seen.push(e));
    await linkBus(
      bus,
      {
        notify: () => Promise.reject(new Error('database is down')),
        listen: async () => async () => undefined,
      },
      { instanceId: 'a', resolveSummary: async () => null, onError },
    );
    expect(() => bus.publish('bin_1', { type: 'cleared' })).not.toThrow();
    await settle();
    expect(seen).toEqual([{ type: 'cleared' }]);
    expect(onError).toHaveBeenCalledOnce();
  });

  it('reports a failing summary read and carries on with the next message', async () => {
    const h = hub();
    const a = await instance(h, 'a');
    const onError = vi.fn();
    const bus = new EventBus();
    const seen: BinEvent[] = [];
    bus.subscribe('bin_1', (e) => seen.push(e));
    await linkBus(bus, h.channel(), {
      instanceId: 'b',
      resolveSummary: async () => {
        throw new Error('read failed');
      },
      onError,
    });
    a.bus.publish('bin_1', { type: 'request', request: summary('req_1') });
    a.bus.publish('bin_1', { type: 'cleared' });
    await settle();
    expect(onError).toHaveBeenCalledOnce();
    expect(seen).toEqual([{ type: 'cleared' }]);
  });

  it('gives up on a backlog it cannot keep up with and makes clients resynchronise', async () => {
    const h = hub();
    const a = await instance(h, 'a');
    const bus = new EventBus();
    const closed = vi.fn();
    bus.registerCloser(closed);
    bus.subscribe('bin_1', () => undefined);
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    await linkBus(bus, h.channel(), {
      instanceId: 'b',
      maxPending: 5,
      resolveSummary: async (_b, id) => {
        await gate;
        return summary(id);
      },
    });
    for (let i = 0; i < 20; i++) {
      a.bus.publish('bin_1', { type: 'request', request: summary(`req_${i}`) });
    }
    await settle();
    expect(closed).toHaveBeenCalled();
    release();
  });

  it('stops listening and stops publishing after it is closed', async () => {
    const h = hub();
    const a = await instance(h, 'a');
    const b = await instance(h, 'b');
    await b.stop();
    a.bus.publish('bin_1', { type: 'cleared' });
    await settle();
    expect(b.seen).toEqual([]);
    b.bus.publish('bin_1', { type: 'cleared' });
    await settle();
    expect(h.sent).toHaveLength(1);
  });
});
