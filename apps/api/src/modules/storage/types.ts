import type { BinResponse } from '@requestbin/shared';

/** The bin was removed (expired or deleted and purged) before the write could finish. */
export class BinGoneError extends Error {
  constructor() {
    super('The bin no longer exists.');
  }
}

export interface BinRecord {
  id: string;
  name: string | null;
  /** Null for a workspace bin, which is reached through a workspace role instead of a token. */
  managementTokenHash: string | null;
  workspaceId: string | null;
  createdBy: string | null;
  createdAt: Date;
  expiresAt: Date;
  deletedAt: Date | null;
  response: BinResponse | null;
}

export interface CapturedRequestRecord {
  id: string;
  binId: string;
  method: string;
  path: string;
  query: Record<string, string[]>;
  headers: Record<string, string[]>;
  contentType: string | null;
  bodyRaw: string;
  bodyEncoding: 'utf8' | 'base64';
  bodyParsedJson: unknown;
  bodyIsJson: boolean;
  bodySizeBytes: number;
  sourceIp: string | null;
  userAgent: string | null;
  receivedAt: Date;
}

export interface RequestPage {
  items: CapturedRequestRecord[];
  nextAfterId: string | null;
}

export interface RetentionLimits {
  maxRequests: number;
  /** Cap on the summed body size of retained requests. The newest request is always kept. */
  maxBytes: number;
}

export interface BinStore {
  createBin(bin: BinRecord): Promise<void>;
  getBin(id: string): Promise<BinRecord | null>;
  markBinDeleted(id: string, at: Date): Promise<void>;
  setBinResponse(id: string, response: BinResponse | null): Promise<void>;
  /** Rejects with BinGoneError when the bin does not exist. */
  addRequest(request: CapturedRequestRecord, limits: RetentionLimits): Promise<void>;
  listRequests(binId: string, opts: { limit: number; beforeId?: string }): Promise<RequestPage>;
  getRequest(binId: string, requestId: string): Promise<CapturedRequestRecord | null>;
  countRequests(binId: string): Promise<number>;
  clearRequests(binId: string): Promise<number>;
  /** Removes bins that expired or were deleted at or before the cutoff. */
  deleteExpired(cutoff: Date): Promise<number>;
  /** The workspace's bins that are not deleted, newest first. */
  listWorkspaceBins(
    workspaceId: string,
    opts: { limit: number; offset: number },
  ): Promise<BinRecord[]>;
  /** Removes the workspace's bins and their requests for good. Returns the ids that went. */
  deleteWorkspaceBins(workspaceId: string): Promise<string[]>;
  /**
   * Retention enforcement: removes the workspace's bins created before the cutoff, however alive
   * they are, with their requests. Returns the ids, so live ones can announce their end.
   */
  purgeWorkspaceBinsBefore(workspaceId: string, cutoff: Date): Promise<string[]>;

  createShare(share: BinShareRecord): Promise<void>;
  /** Resolves a presented share token, however stale: the caller decides what expired means. */
  getShareByTokenHash(tokenHash: string): Promise<BinShareRecord | null>;
  /** Every share of the bin, newest first, revoked ones included: owners see what exists. */
  listShares(binId: string): Promise<BinShareRecord[]>;
  /** Revokes a share of that bin. False when it does not exist there or is already revoked. */
  revokeShare(binId: string, shareId: string, now: Date): Promise<boolean>;
}

export interface BinShareRecord {
  id: string;
  binId: string;
  tokenHash: string;
  createdBy: string | null;
  createdAt: Date;
  expiresAt: Date;
  revokedAt: Date | null;
}
