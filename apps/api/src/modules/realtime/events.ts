import type { RequestSummary } from '@requestbin/shared';

export type BinEvent =
  | { type: 'request'; request: RequestSummary }
  | { type: 'cleared' }
  | { type: 'deleted' }
  | { type: 'expired' };

export type BinEventListener = (event: BinEvent) => void;

/** In-process fan-out. Publishing never waits on subscribers and never throws. */
export class EventBus {
  private listeners = new Map<string, Set<BinEventListener>>();
  private closers = new Set<() => void>();
  private remote: ((binId: string, event: BinEvent) => void) | null = null;

  /** Forwards what is published here to other API instances (see `linkBus`). */
  setRemote(forward: ((binId: string, event: BinEvent) => void) | null): void {
    this.remote = forward;
  }

  subscribe(binId: string, listener: BinEventListener): () => void {
    let set = this.listeners.get(binId);
    if (!set) this.listeners.set(binId, (set = new Set()));
    set.add(listener);
    return () => {
      set.delete(listener);
      if (set.size === 0) this.listeners.delete(binId);
    };
  }

  /** Delivers to this process and tells the other instances. */
  publish(binId: string, event: BinEvent): void {
    this.publishLocal(binId, event);
    try {
      this.remote?.(binId, event);
    } catch {
      /* telling other instances must never affect capture */
    }
  }

  /** Delivers to this process only. */
  publishLocal(binId: string, event: BinEvent): void {
    for (const listener of this.listeners.get(binId) ?? []) {
      try {
        listener(event);
      } catch {
        /* a broken subscriber must not affect capture */
      }
    }
  }

  subscriberCount(binId: string): number {
    return this.listeners.get(binId)?.size ?? 0;
  }

  registerCloser(close: () => void): () => void {
    this.closers.add(close);
    return () => this.closers.delete(close);
  }

  closeAll(): void {
    for (const close of [...this.closers]) close();
  }
}
