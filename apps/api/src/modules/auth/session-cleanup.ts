import type { CleanupLogger } from '../storage/retention-cleanup';
import type { TeamStore } from '../storage/team-types';

export async function purgeExpiredSessions(team: TeamStore, now: Date, log?: CleanupLogger) {
  try {
    const removed = await team.deleteExpiredSessions(now);
    if (removed > 0) log?.info({ removed }, 'expired sessions removed');
    return removed;
  } catch (err) {
    log?.error({ err: err instanceof Error ? err.message : 'unknown' }, 'session cleanup failed');
    return 0;
  }
}

export function startSessionCleanup(
  team: TeamStore,
  intervalSeconds: number,
  clock: () => Date,
  log?: CleanupLogger,
) {
  void purgeExpiredSessions(team, clock(), log);
  const timer = setInterval(
    () => void purgeExpiredSessions(team, clock(), log),
    intervalSeconds * 1000,
  );
  timer.unref();
  return () => clearInterval(timer);
}
