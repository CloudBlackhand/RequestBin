import type { TeamStore } from './team-types';
import type { BinStore } from './types';
import type { CleanupLogger } from './retention-cleanup';

/**
 * Enforces each workspace's hard cap: bins and audit entries older than the workspace's
 * retentionSeconds are deleted outright. Unlike expiry, this is not a soft tombstone —
 * retention exists so the data is gone. Runs on the same cadence as the expiry cleanup.
 */
export async function runWorkspaceRetention(
  bins: BinStore,
  team: TeamStore,
  now: Date,
  log?: CleanupLogger,
) {
  try {
    const policies = await team.listRetentionPolicies();
    for (const policy of policies) {
      const cutoff = new Date(now.getTime() - policy.retentionSeconds * 1000);
      const removedBins = await bins.purgeWorkspaceBinsBefore(policy.workspaceId, cutoff);
      const removedEntries = await team.deleteAuditEntriesBefore(policy.workspaceId, cutoff);
      if (removedBins.length > 0 || removedEntries > 0) {
        log?.info(
          { workspaceId: policy.workspaceId, removedBins: removedBins.length, removedEntries },
          'workspace retention enforced',
        );
      }
    }
  } catch (err) {
    log?.error(
      { err: err instanceof Error ? err.message : 'unknown' },
      'workspace retention failed',
    );
  }
}

export function startWorkspaceRetention(
  bins: BinStore,
  team: TeamStore,
  intervalSeconds: number,
  clock: () => Date,
  log?: CleanupLogger,
) {
  void runWorkspaceRetention(bins, team, clock(), log);
  const timer = setInterval(
    () => void runWorkspaceRetention(bins, team, clock(), log),
    intervalSeconds * 1000,
  );
  timer.unref();
  return () => clearInterval(timer);
}
