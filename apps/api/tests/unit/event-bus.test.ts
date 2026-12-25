import { describe, expect, it } from 'vitest';
import { EventBus, type BinEvent } from '../../src/modules/realtime/events';

describe('EventBus', () => {
  it('delivers events only to subscribers of the same bin', () => {
    const bus = new EventBus();
    const a: BinEvent[] = [];
    const b: BinEvent[] = [];
    bus.subscribe('a', (e) => a.push(e));
    bus.subscribe('b', (e) => b.push(e));
    bus.publish('a', { type: 'cleared' });
    expect(a).toEqual([{ type: 'cleared' }]);
    expect(b).toEqual([]);
  });

  it('keeps delivering and never throws when a subscriber fails', () => {
    const bus = new EventBus();
    const received: BinEvent[] = [];
    bus.subscribe('a', () => {
      throw new Error('boom');
    });
    bus.subscribe('a', (e) => received.push(e));
    expect(() => bus.publish('a', { type: 'deleted' })).not.toThrow();
    expect(received).toEqual([{ type: 'deleted' }]);
  });

  it('stops delivering after unsubscribe and frees empty entries', () => {
    const bus = new EventBus();
    const received: BinEvent[] = [];
    const off = bus.subscribe('a', (e) => received.push(e));
    off();
    bus.publish('a', { type: 'cleared' });
    expect(received).toEqual([]);
    expect(bus.subscriberCount('a')).toBe(0);
  });

  it('closeAll invokes every registered closer', () => {
    const bus = new EventBus();
    let closed = 0;
    bus.registerCloser(() => closed++);
    bus.registerCloser(() => closed++);
    bus.closeAll();
    expect(closed).toBe(2);
  });
});
