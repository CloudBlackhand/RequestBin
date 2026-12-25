export interface RateDecision {
  allowed: boolean;
  retryAfterSeconds: number;
}

/** Fixed-window counter per key. In-memory, so limits apply per API instance. */
export class RateLimiter {
  private windows = new Map<string, { start: number; count: number }>();
  private lastPrune = 0;

  constructor(
    private readonly max: number,
    private readonly windowMs: number,
    private readonly now: () => number = Date.now,
  ) {}

  hit(key: string): RateDecision {
    const t = this.now();
    this.prune(t);
    let w = this.windows.get(key);
    if (!w || t - w.start >= this.windowMs) {
      w = { start: t, count: 0 };
      this.windows.set(key, w);
    }
    w.count++;
    return {
      allowed: w.count <= this.max,
      retryAfterSeconds: Math.max(1, Math.ceil((w.start + this.windowMs - t) / 1000)),
    };
  }

  get size(): number {
    return this.windows.size;
  }

  private prune(t: number) {
    if (t - this.lastPrune < this.windowMs) return;
    this.lastPrune = t;
    for (const [key, w] of this.windows) if (t - w.start >= this.windowMs) this.windows.delete(key);
  }
}
