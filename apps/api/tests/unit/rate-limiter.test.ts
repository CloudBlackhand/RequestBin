import { describe, expect, it } from 'vitest';
import { RateLimiter } from '../../src/lib/rate-limiter';

describe('RateLimiter', () => {
  it('allows up to max hits per window and then blocks with a retry hint', () => {
    let t = 0;
    const limiter = new RateLimiter(3, 60_000, () => t);
    expect([1, 2, 3].map(() => limiter.hit('a').allowed)).toEqual([true, true, true]);
    t = 10_000;
    const blocked = limiter.hit('a');
    expect(blocked).toEqual({ allowed: false, retryAfterSeconds: 50 });
  });

  it('tracks keys independently and resets after the window', () => {
    let t = 0;
    const limiter = new RateLimiter(1, 1000, () => t);
    expect(limiter.hit('a').allowed).toBe(true);
    expect(limiter.hit('a').allowed).toBe(false);
    expect(limiter.hit('b').allowed).toBe(true);
    t = 1000;
    expect(limiter.hit('a').allowed).toBe(true);
  });

  it('prunes expired windows so memory does not grow without bound', () => {
    let t = 0;
    const limiter = new RateLimiter(5, 1000, () => t);
    for (let i = 0; i < 100; i++) limiter.hit(`k${i}`);
    expect(limiter.size).toBe(100);
    t = 5000;
    limiter.hit('fresh');
    expect(limiter.size).toBe(1);
  });
});
