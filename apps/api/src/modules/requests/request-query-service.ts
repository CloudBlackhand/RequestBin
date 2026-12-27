import type {
  CapturedRequestDetail,
  RequestListResponse,
  SearchResponse,
} from '@requestbin/shared';
import { decodeCursor, encodeCursor } from '../../lib/cursor';
import { errors } from '../../lib/errors';
import type { BinStore } from '../storage/types';
import { matchRequest } from './search';
import { toDetail, toSummary } from './serializers';

export class RequestQueryService {
  constructor(private readonly store: BinStore) {}

  async list(
    binId: string,
    opts: { limit: number; cursor?: string },
  ): Promise<RequestListResponse> {
    let beforeId: string | undefined;
    if (opts.cursor) {
      beforeId = decodeCursor(opts.cursor) ?? undefined;
      if (!beforeId) throw errors.invalidRequest('Invalid cursor.');
    }
    const page = await this.store.listRequests(binId, { limit: opts.limit, beforeId });
    return {
      items: page.items.map(toSummary),
      nextCursor: page.nextAfterId ? encodeCursor(page.nextAfterId) : null,
    };
  }

  async detail(binId: string, requestId: string, redact: boolean): Promise<CapturedRequestDetail> {
    const record = await this.store.getRequest(binId, requestId);
    if (!record) throw errors.requestNotFound();
    return toDetail(record, redact);
  }

  /** Scans the bin newest first and stops once it has one more match than `limit`. */
  async search(binId: string, query: string, limit: number): Promise<SearchResponse> {
    const needle = query.toLowerCase();
    const items: SearchResponse['items'] = [];
    let beforeId: string | undefined;
    do {
      const page = await this.store.listRequests(binId, { limit: 100, beforeId });
      for (const record of page.items) {
        const matches = matchRequest(record, needle);
        if (matches.length === 0) continue;
        if (items.length === limit) return { items, truncated: true };
        items.push({ ...toSummary(record), matches });
      }
      beforeId = page.nextAfterId ?? undefined;
    } while (beforeId);
    return { items, truncated: false };
  }
}
