import type { BinResponse } from '@requestbin/shared';
import {
  BinGoneError,
  type BinRecord,
  type BinShareRecord,
  type BinStore,
  type CapturedRequestRecord,
  type RequestPage,
  type RetentionLimits,
} from './types';

export class InMemoryStore implements BinStore {
  private bins = new Map<string, BinRecord>();
  private requests = new Map<string, CapturedRequestRecord[]>();
  private shares = new Map<string, BinShareRecord>();

  private dropBin(id: string) {
    this.bins.delete(id);
    this.requests.delete(id);
    for (const [shareId, share] of this.shares) if (share.binId === id) this.shares.delete(shareId);
  }

  async createBin(bin: BinRecord) {
    this.bins.set(bin.id, { ...bin });
    this.requests.set(bin.id, []);
  }

  async getBin(id: string) {
    const bin = this.bins.get(id);
    return bin ? { ...bin } : null;
  }

  async setBinResponse(id: string, response: BinResponse | null) {
    const bin = this.bins.get(id);
    if (bin) bin.response = response;
  }

  async markBinDeleted(id: string, at: Date) {
    const bin = this.bins.get(id);
    if (bin) bin.deletedAt = at;
    this.requests.set(id, []);
  }

  async addRequest(request: CapturedRequestRecord, { maxRequests, maxBytes }: RetentionLimits) {
    const list = this.requests.get(request.binId);
    if (!list) throw new BinGoneError();
    list.push(request);
    if (list.length > maxRequests) list.splice(0, list.length - maxRequests);
    let total = list.reduce((sum, r) => sum + r.bodySizeBytes, 0);
    while (list.length > 1 && total > maxBytes) total -= list.shift()!.bodySizeBytes;
  }

  async listRequests(
    binId: string,
    { limit, beforeId }: { limit: number; beforeId?: string },
  ): Promise<RequestPage> {
    const newestFirst = [...(this.requests.get(binId) ?? [])].sort((a, b) =>
      a.id < b.id ? 1 : -1,
    );
    const eligible = beforeId ? newestFirst.filter((r) => r.id < beforeId) : newestFirst;
    const items = eligible.slice(0, limit);
    const last = items[items.length - 1];
    return { items, nextAfterId: eligible.length > limit && last ? last.id : null };
  }

  async listWorkspaceBins(
    workspaceId: string,
    { limit, offset }: { limit: number; offset: number },
  ) {
    return [...this.bins.values()]
      .filter((b) => b.workspaceId === workspaceId && !b.deletedAt)
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime() || (a.id < b.id ? 1 : -1))
      .slice(offset, offset + limit)
      .map((b) => ({ ...b }));
  }

  async purgeWorkspaceBinsBefore(workspaceId: string, cutoff: Date) {
    const ids = [...this.bins.values()]
      .filter((b) => b.workspaceId === workspaceId && b.createdAt < cutoff)
      .map((b) => b.id);
    for (const id of ids) this.dropBin(id);
    return ids;
  }

  async deleteWorkspaceBins(workspaceId: string) {
    const ids = [...this.bins.values()]
      .filter((b) => b.workspaceId === workspaceId)
      .map((b) => b.id);
    for (const id of ids) this.dropBin(id);
    return ids;
  }

  async getRequest(binId: string, requestId: string) {
    return this.requests.get(binId)?.find((r) => r.id === requestId) ?? null;
  }

  async countRequests(binId: string) {
    return this.requests.get(binId)?.length ?? 0;
  }

  async clearRequests(binId: string) {
    const count = this.requests.get(binId)?.length ?? 0;
    this.requests.set(binId, []);
    return count;
  }

  async deleteExpired(cutoff: Date) {
    let removed = 0;
    for (const [id, bin] of this.bins) {
      if (bin.expiresAt <= cutoff || (bin.deletedAt && bin.deletedAt <= cutoff)) {
        this.dropBin(id);
        removed++;
      }
    }
    return removed;
  }

  async createShare(share: BinShareRecord) {
    for (const existing of this.shares.values()) {
      if (existing.tokenHash === share.tokenHash) throw new Error('share token hash in use');
    }
    this.shares.set(share.id, { ...share });
  }

  async getShareByTokenHash(tokenHash: string) {
    for (const share of this.shares.values()) {
      if (share.tokenHash === tokenHash) return { ...share };
    }
    return null;
  }

  async listShares(binId: string) {
    return [...this.shares.values()]
      .filter((s) => s.binId === binId)
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime() || (a.id < b.id ? 1 : -1))
      .map((s) => ({ ...s }));
  }

  async revokeShare(binId: string, shareId: string, now: Date) {
    const share = this.shares.get(shareId);
    if (!share || share.binId !== binId || share.revokedAt) return false;
    share.revokedAt = now;
    return true;
  }
}
