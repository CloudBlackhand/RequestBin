import type { BinStore } from './types';

export interface CleanupLogger {
  info(obj: object, msg: string): void;
  error(obj: object, msg: string): void;
}

/**
 * Purges bins that expired or were deleted more than `graceSeconds` ago. Until then the bin
 * row stays as a tombstone, so owners keep seeing 410 BIN_EXPIRED / BIN_DELETED, not 401.
 */
export async function runCleanup(
  store: BinStore,
  now: Date,
  log?: CleanupLogger,
  graceSeconds = 0,
) {
  try {
    const removed = await store.deleteExpired(new Date(now.getTime() - graceSeconds * 1000));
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
  graceSeconds = 0,
) {
  void runCleanup(store, clock(), log, graceSeconds);
  const timer = setInterval(
    () => void runCleanup(store, clock(), log, graceSeconds),
    intervalSeconds * 1000,
  );
  timer.unref();
  return () => clearInterval(timer);
}
