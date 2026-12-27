import type { BinResponse } from '@requestbin/shared';
import { and, count, desc, eq, isNull, lt, lte, notInArray, or, sql } from 'drizzle-orm';
import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core';
import type * as schema from '../../db/schema';
import { binShares, bins, capturedRequests } from '../../db/schema';
import {
  BinGoneError,
  type BinRecord,
  type BinShareRecord,
  type BinStore,
  type CapturedRequestRecord,
  type RequestPage,
  type RetentionLimits,
} from './types';

const FOREIGN_KEY_VIOLATION = '23503';

/** Drizzle wraps driver errors, so look through the whole cause chain for the SQLSTATE. */
function isForeignKeyViolation(err: unknown): boolean {
  for (let current = err, depth = 0; current && depth < 5; depth++) {
    if ((current as { code?: unknown }).code === FOREIGN_KEY_VIOLATION) return true;
    current = (current as { cause?: unknown }).cause;
  }
  return false;
}

export type Database = PgDatabase<PgQueryResultHKT, typeof schema>;

type RequestRow = typeof capturedRequests.$inferSelect;

const toRecord = (r: RequestRow): CapturedRequestRecord => ({
  id: r.id,
  binId: r.binId,
  method: r.method,
  path: r.path,
  query: r.queryJson,
  headers: r.headersJson,
  contentType: r.contentType,
  bodyRaw: r.bodyRaw,
  bodyEncoding: r.bodyEncoding,
  bodyParsedJson: r.bodyParsedJson,
  bodyIsJson: r.bodyIsJson,
  bodySizeBytes: r.bodySizeBytes,
  sourceIp: r.sourceIp,
  userAgent: r.userAgent,
  receivedAt: r.receivedAt,
});

export class PostgresStore implements BinStore {
  constructor(private readonly db: Database) {}

  async createBin(bin: BinRecord) {
    await this.db.insert(bins).values(bin);
  }

  async getBin(id: string) {
    const [row] = await this.db.select().from(bins).where(eq(bins.id, id)).limit(1);
    return row ?? null;
  }

  async setBinResponse(id: string, response: BinResponse | null) {
    await this.db.update(bins).set({ response }).where(eq(bins.id, id));
  }

  async markBinDeleted(id: string, at: Date) {
    await this.db.transaction(async (tx) => {
      await tx.update(bins).set({ deletedAt: at }).where(eq(bins.id, id));
      await tx.delete(capturedRequests).where(eq(capturedRequests.binId, id));
    });
  }

  async addRequest(request: CapturedRequestRecord, limits: RetentionLimits) {
    try {
      await this.insertWithRetention(request, limits);
    } catch (err) {
      if (isForeignKeyViolation(err)) throw new BinGoneError();
      throw err;
    }
  }

  private async insertWithRetention(
    request: CapturedRequestRecord,
    { maxRequests, maxBytes }: RetentionLimits,
  ) {
    await this.db.transaction(async (tx) => {
      // Writers to one bin queue up here, so concurrent captures cannot each keep a full set.
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${request.binId}, 0))`);
      await tx.insert(capturedRequests).values({
        id: request.id,
        binId: request.binId,
        method: request.method,
        path: request.path,
        queryJson: request.query,
        headersJson: request.headers,
        contentType: request.contentType,
        bodyRaw: request.bodyRaw,
        bodyEncoding: request.bodyEncoding,
        bodyParsedJson: request.bodyParsedJson,
        bodyIsJson: request.bodyIsJson,
        bodySizeBytes: request.bodySizeBytes,
        sourceIp: request.sourceIp,
        userAgent: request.userAgent,
        receivedAt: request.receivedAt,
      });
      const keep = tx
        .select({ id: capturedRequests.id })
        .from(capturedRequests)
        .where(eq(capturedRequests.binId, request.binId))
        .orderBy(desc(capturedRequests.id))
        .limit(maxRequests);
      await tx
        .delete(capturedRequests)
        .where(
          and(eq(capturedRequests.binId, request.binId), notInArray(capturedRequests.id, keep)),
        );
      await tx.execute(sql`
        DELETE FROM captured_requests
        WHERE bin_id = ${request.binId} AND id IN (
          SELECT id FROM (
            SELECT id,
              SUM(body_size_bytes) OVER (ORDER BY id DESC) AS running,
              ROW_NUMBER() OVER (ORDER BY id DESC) AS position
            FROM captured_requests
            WHERE bin_id = ${request.binId}
          ) newest_first
          WHERE running > ${maxBytes} AND position > 1
        )
      `);
    });
  }

  async listRequests(
    binId: string,
    { limit, beforeId }: { limit: number; beforeId?: string },
  ): Promise<RequestPage> {
    const rows = await this.db
      .select()
      .from(capturedRequests)
      .where(
        beforeId
          ? and(eq(capturedRequests.binId, binId), lt(capturedRequests.id, beforeId))
          : eq(capturedRequests.binId, binId),
      )
      .orderBy(desc(capturedRequests.id))
      .limit(limit + 1);
    const items = rows.slice(0, limit).map(toRecord);
    const last = items[items.length - 1];
    return { items, nextAfterId: rows.length > limit && last ? last.id : null };
  }

  async listWorkspaceBins(
    workspaceId: string,
    { limit, offset }: { limit: number; offset: number },
  ) {
    return this.db
      .select()
      .from(bins)
      .where(and(eq(bins.workspaceId, workspaceId), isNull(bins.deletedAt)))
      .orderBy(desc(bins.createdAt), desc(bins.id))
      .limit(limit)
      .offset(offset);
  }

  async purgeWorkspaceBinsBefore(workspaceId: string, cutoff: Date) {
    const rows = await this.db
      .delete(bins)
      .where(and(eq(bins.workspaceId, workspaceId), lt(bins.createdAt, cutoff)))
      .returning({ id: bins.id });
    return rows.map((r) => r.id);
  }

  async deleteWorkspaceBins(workspaceId: string) {
    const rows = await this.db
      .delete(bins)
      .where(eq(bins.workspaceId, workspaceId))
      .returning({ id: bins.id });
    return rows.map((r) => r.id);
  }

  async createShare(share: BinShareRecord) {
    await this.db.insert(binShares).values(share);
  }

  async getShareByTokenHash(tokenHash: string) {
    const [row] = await this.db.select().from(binShares).where(eq(binShares.tokenHash, tokenHash));
    return row ?? null;
  }

  async listShares(binId: string) {
    return this.db
      .select()
      .from(binShares)
      .where(eq(binShares.binId, binId))
      .orderBy(desc(binShares.createdAt), desc(binShares.id));
  }

  async revokeShare(binId: string, shareId: string, now: Date) {
    const rows = await this.db
      .update(binShares)
      .set({ revokedAt: now })
      .where(
        and(eq(binShares.id, shareId), eq(binShares.binId, binId), isNull(binShares.revokedAt)),
      )
      .returning({ id: binShares.id });
    return rows.length > 0;
  }

  async getRequest(binId: string, requestId: string) {
    const [row] = await this.db
      .select()
      .from(capturedRequests)
      .where(and(eq(capturedRequests.binId, binId), eq(capturedRequests.id, requestId)))
      .limit(1);
    return row ? toRecord(row) : null;
  }

  async countRequests(binId: string) {
    const [row] = await this.db
      .select({ n: count() })
      .from(capturedRequests)
      .where(eq(capturedRequests.binId, binId));
    return row?.n ?? 0;
  }

  async clearRequests(binId: string) {
    const removed = await this.db
      .delete(capturedRequests)
      .where(eq(capturedRequests.binId, binId))
      .returning({ id: capturedRequests.id });
    return removed.length;
  }

  async deleteExpired(cutoff: Date) {
    const removed = await this.db
      .delete(bins)
      .where(or(lte(bins.expiresAt, cutoff), lte(bins.deletedAt, cutoff)))
      .returning({ id: bins.id });
    return removed.length;
  }
}
