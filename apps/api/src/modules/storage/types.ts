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
  managementTokenHash: string;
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
}
