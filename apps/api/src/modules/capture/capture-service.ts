import type { Config } from '../../config';
import { errors } from '../../lib/errors';
import {
  BinGoneError,
  type BinRecord,
  type BinStore,
  type CapturedRequestRecord,
} from '../storage/types';
import type { EventBus } from '../realtime/events';
import { toSummary } from '../requests/serializers';
import { headersFromRaw, normalizeBody, parseQuery, pathFromUrl } from './normalize';

export interface IncomingRequest {
  method: string;
  url: string;
  rawHeaders: readonly string[];
  body: Buffer | undefined;
  ip: string | null;
}

export class CaptureService {
  constructor(
    private readonly store: BinStore,
    private readonly config: Config,
    private readonly newRequestId: () => string,
    private readonly clock: () => Date,
    private readonly bus?: EventBus,
  ) {}

  async capture(bin: BinRecord, incoming: IncomingRequest): Promise<CapturedRequestRecord> {
    const headers = headersFromRaw(incoming.rawHeaders);
    const contentType = headers['content-type']?.[0] ?? null;
    const body = normalizeBody(incoming.body, contentType);
    const record: CapturedRequestRecord = {
      id: this.newRequestId(),
      binId: bin.id,
      method: incoming.method,
      path: pathFromUrl(incoming.url),
      query: parseQuery(incoming.url),
      headers,
      contentType,
      bodyRaw: body.raw,
      bodyEncoding: body.encoding,
      bodyParsedJson: body.parsed,
      bodyIsJson: body.isJson,
      bodySizeBytes: body.sizeBytes,
      sourceIp: incoming.ip,
      userAgent: headers['user-agent']?.[0] ?? null,
      receivedAt: this.clock(),
    };
    try {
      await this.store.addRequest(record, {
        maxRequests: this.config.MAX_REQUESTS_PER_BIN,
        maxBytes: this.config.MAX_BIN_BYTES,
      });
    } catch (err) {
      // The bin expired and was purged between the lookup and the write: same answer as an unknown bin.
      if (err instanceof BinGoneError) throw errors.binNotFound();
      throw err;
    }
    this.bus?.publish(bin.id, { type: 'request', request: toSummary(record) });
    return record;
  }
}
