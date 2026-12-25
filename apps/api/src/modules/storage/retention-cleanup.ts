import type { BinStore } from './types';

export interface CleanupLogger {
  info(obj: object, msg: string): void;
  error(obj: object, msg: string): void;
}

export async function runCleanup(store: BinStore, now: Date, log?: CleanupLogger) {
  try {
    const removed = await store.deleteExpired(now);
    if (removed > 0) log?.info({ removed }, 'expired bins removed');
    return removed;
  } catch (err) {
    log?.error({ err: err instanceof Error ? err.message : 'unknown' }, 'retention cleanup failed');
    return 0;
  }
}

export function startRetentionCleanup(
  store: BinStore,
  intervalSeconds: number,
  clock: () => Date,
  log?: CleanupLogger,
) {
  void runCleanup(store, clock(), log);
  const timer = setInterval(() => void runCleanup(store, clock(), log), intervalSeconds * 1000);
  timer.unref();
  return () => clearInterval(timer);
}
