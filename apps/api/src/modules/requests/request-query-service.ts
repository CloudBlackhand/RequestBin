import type { CapturedRequestDetail, RequestListResponse } from '@requestbin/shared';
import { decodeCursor, encodeCursor } from '../../lib/cursor';
import { errors } from '../../lib/errors';
import type { BinStore } from '../storage/types';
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
}
