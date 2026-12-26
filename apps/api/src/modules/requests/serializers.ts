import { redactHeaders } from '@requestbin/shared';
import type { CapturedRequestDetail, RequestSummary } from '@requestbin/shared';
import type { CapturedRequestRecord } from '../storage/types';
import { boundaryFromContentType, parseMultipart } from './multipart';

function multipartOf(r: CapturedRequestRecord) {
  if (!boundaryFromContentType(r.contentType)) return null;
  return parseMultipart(Buffer.from(r.bodyRaw, r.bodyEncoding), r.contentType);
}

export const toSummary = (r: CapturedRequestRecord): RequestSummary => ({
  id: r.id,
  method: r.method,
  path: r.path,
  contentType: r.contentType,
  sizeBytes: r.bodySizeBytes,
  receivedAt: r.receivedAt.toISOString(),
});

export const toDetail = (r: CapturedRequestRecord, redact: boolean): CapturedRequestDetail => ({
  id: r.id,
  binId: r.binId,
  method: r.method,
  path: r.path,
  query: r.query,
  headers: redact ? redactHeaders(r.headers) : r.headers,
  headersRedacted: redact,
  contentType: r.contentType,
  userAgent: r.userAgent,
  body: {
    raw: r.bodyRaw,
    encoding: r.bodyEncoding,
    parsed: r.bodyParsedJson,
    isJson: r.bodyIsJson,
    sizeBytes: r.bodySizeBytes,
    multipart: multipartOf(r),
  },
  receivedAt: r.receivedAt.toISOString(),
  source: { ip: r.sourceIp },
});
