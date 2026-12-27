import type { BinShareView } from '@requestbin/shared';
import type { Config } from '../../config';
import { errors } from '../../lib/errors';
import { generateShareId, generateShareToken, hashToken } from '../../lib/security';
import { writeAudit, type ActorRef } from '../audit/write';
import type { TeamStore } from '../storage/team-types';
import type { BinRecord, BinShareRecord, BinStore } from '../storage/types';

export const DEFAULT_SHARE_TTL_SECONDS = 7 * 86_400;
export const MAX_SHARE_TTL_SECONDS = 30 * 86_400;

const shareUrl = (config: Config, token: string) =>
  // The token rides in the fragment, so it never reaches access logs or referers.
  `${config.PUBLIC_BASE_URL.replace(/\/+$/, '')}/share#token=${token}`;

export const shareView = (
  config: Config,
  share: BinShareRecord,
  token: string | null,
): BinShareView => ({
  id: share.id,
  // Only the creation response carries the token; later views cannot reconstruct it.
  shareUrl: token ? shareUrl(config, token) : `${config.PUBLIC_BASE_URL.replace(/\/+$/, '')}/share`,
  createdBy: share.createdBy,
  createdAt: share.createdAt.toISOString(),
  expiresAt: share.expiresAt.toISOString(),
  revokedAt: share.revokedAt?.toISOString() ?? null,
});

/**
 * Creates a read-only share of the bin. The caller proves write access first — a member of the
 * workspace, or the management token of an anonymous bin. Workspace bins audit it.
 */
export async function createShare(
  store: BinStore,
  team: TeamStore | null,
  config: Config,
  now: Date,
  bin: BinRecord,
  actor: ActorRef | null,
  ttlSeconds?: number,
): Promise<BinShareView & { token: string }> {
  const ttl = ttlSeconds ?? DEFAULT_SHARE_TTL_SECONDS;
  const token = generateShareToken();
  const share: BinShareRecord = {
    id: generateShareId(),
    binId: bin.id,
    tokenHash: hashToken(token),
    createdBy: actor?.type === 'user' ? actor.id : null,
    createdAt: now,
    expiresAt: new Date(now.getTime() + ttl * 1000),
    revokedAt: null,
  };
  await store.createShare(share);
  if (bin.workspaceId && actor && team) {
    await writeAudit(team, now, {
      workspaceId: bin.workspaceId,
      actor,
      action: 'share-created',
      targetType: 'bin',
      targetId: bin.id,
      targetLabel: bin.name,
      details: { shareId: share.id, expiresAt: share.expiresAt.toISOString() },
    });
  }
  return { ...shareView(config, share, token), token };
}

export async function revokeShare(
  store: BinStore,
  team: TeamStore | null,
  now: Date,
  bin: BinRecord,
  actor: ActorRef | null,
  shareId: string,
): Promise<void> {
  if (!(await store.revokeShare(bin.id, shareId, now))) throw errors.shareInvalid();
  if (bin.workspaceId && actor && team) {
    await writeAudit(team, now, {
      workspaceId: bin.workspaceId,
      actor,
      action: 'share-revoked',
      targetType: 'bin',
      targetId: bin.id,
      targetLabel: bin.name,
      details: { shareId },
    });
  }
}

/**
 * Resolves a presented share token to a live share. Unknown, revoked and expired shares all
 * answer the same 404, so a link's state cannot be probed apart.
 */
export async function resolveShare(
  store: BinStore,
  token: string | undefined,
  now: Date,
): Promise<BinShareRecord> {
  const share = token ? await store.getShareByTokenHash(hashToken(token)) : null;
  if (!share || share.revokedAt || share.expiresAt <= now) throw errors.shareInvalid();
  return share;
}
