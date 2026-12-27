import { z } from 'zod';

export * from './audit';
export * from './export';
export * from './replay';
export * from './roles';
export * from './sse';

export const REDACTED_VALUE = '[REDACTED]';

export const SENSITIVE_HEADERS: ReadonlySet<string> = new Set([
  'authorization',
  'proxy-authorization',
  'cookie',
  'set-cookie',
  'x-api-key',
  'api-key',
  'apikey',
  'x-auth-token',
  'x-access-token',
  'x-csrf-token',
  'x-xsrf-token',
]);

export type HeaderMap = Record<string, string[]>;

export function isSensitiveHeader(name: string): boolean {
  return SENSITIVE_HEADERS.has(name.toLowerCase());
}

export function redactHeaders(headers: HeaderMap): HeaderMap {
  const out: HeaderMap = {};
  for (const [name, values] of Object.entries(headers)) {
    out[name] = isSensitiveHeader(name) ? values.map(() => REDACTED_VALUE) : [...values];
  }
  return out;
}

export const createBinInputSchema = z.object({
  name: z.string().trim().min(1).max(100).optional(),
  ttlSeconds: z.number().int().min(60).optional(),
  /** Creates the bin inside this workspace. Needs a signed-in member. */
  workspaceId: z.string().min(1).max(100).optional(),
});
export type CreateBinInput = z.infer<typeof createBinInputSchema>;

export const RESPONSE_LIMITS = {
  maxBodyBytes: 64 * 1024,
  maxDelayMs: 10_000,
  maxHeaders: 20,
  maxHeaderValueLength: 1024,
} as const;

/** Headers the server owns or that would let a bin act outside its sandbox. */
const FORBIDDEN_RESPONSE_HEADERS: ReadonlySet<string> = new Set([
  'set-cookie',
  'set-cookie2',
  'location',
  'content-length',
  'transfer-encoding',
  'connection',
  'keep-alive',
  'upgrade',
  'te',
  'trailer',
  'proxy-authenticate',
  'host',
  'date',
  'server',
  'content-security-policy',
  'content-security-policy-report-only',
  'x-content-type-options',
  'strict-transport-security',
]);

export const isForbiddenResponseHeader = (name: string): boolean => {
  const lower = name.toLowerCase();
  return FORBIDDEN_RESPONSE_HEADERS.has(lower) || lower.startsWith('access-control-');
};

const HEADER_NAME = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/;
const HEADER_VALUE = /^[\t\x20-\x7e]*$/;
// jsonb rejects NUL and unpaired surrogates, so they never reach storage.
const NUL = String.fromCharCode(0);
const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;

export const binResponseSchema = z
  .object({
    status: z.number().int().min(200).max(599),
    headers: z.record(z.string(), z.string()).default({}),
    body: z.string().default(''),
    delayMs: z.number().int().min(0).max(RESPONSE_LIMITS.maxDelayMs).default(0),
  })
  .strict()
  .superRefine((value, ctx) => {
    const fail = (message: string, path: (string | number)[]) =>
      ctx.addIssue({ code: 'custom', message, path });

    const names = Object.keys(value.headers);
    if (names.length > RESPONSE_LIMITS.maxHeaders) {
      fail(`at most ${RESPONSE_LIMITS.maxHeaders} headers are allowed`, ['headers']);
    }
    const seen = new Set<string>();
    for (const name of names) {
      const lower = name.toLowerCase();
      if (!HEADER_NAME.test(name)) fail('invalid header name', ['headers', name]);
      else if (isForbiddenResponseHeader(name)) fail('header is not allowed', ['headers', name]);
      else if (seen.has(lower))
        fail('duplicate header (names are case-insensitive)', ['headers', name]);
      seen.add(lower);
      const header = value.headers[name]!;
      if (!HEADER_VALUE.test(header) || header.length > RESPONSE_LIMITS.maxHeaderValueLength) {
        fail(
          `value must be printable ASCII, at most ${RESPONSE_LIMITS.maxHeaderValueLength} characters`,
          ['headers', name],
        );
      }
    }

    if (new TextEncoder().encode(value.body).length > RESPONSE_LIMITS.maxBodyBytes) {
      fail(`body must not exceed ${RESPONSE_LIMITS.maxBodyBytes} bytes`, ['body']);
    }
    if (value.body.includes(NUL) || LONE_SURROGATE.test(value.body)) {
      fail('body must not contain NUL characters or unpaired surrogates', ['body']);
    }
    if ((value.status === 204 || value.status === 304) && value.body !== '') {
      fail(`status ${value.status} cannot have a body`, ['body']);
    }
  })
  .transform((value) => ({
    ...value,
    headers: Object.fromEntries(
      Object.entries(value.headers).map(([name, header]) => [name.toLowerCase(), header]),
    ),
  }));
export type BinResponse = z.output<typeof binResponseSchema>;
export type BinResponseInput = z.input<typeof binResponseSchema>;

export const listRequestsQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(50),
  cursor: z.string().min(1).max(200).optional(),
});

export const searchRequestsQuerySchema = z.object({
  q: z.string().min(1).max(200),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});

export type SearchField = 'method' | 'path' | 'query' | 'headers' | 'body';

export interface SearchHit extends RequestSummary {
  /** Where the text was found. */
  matches: SearchField[];
}

export interface SearchResponse {
  items: SearchHit[];
  /** True when more requests matched than `limit`. */
  truncated: boolean;
}

export interface WorkspaceSearchHit extends SearchHit {
  binId: string;
  binName: string | null;
}

export interface WorkspaceSearchResponse {
  items: WorkspaceSearchHit[];
  /** True when more requests matched than `limit`, across the workspace's bins. */
  truncated: boolean;
}

export interface BinShareView {
  id: string;
  shareUrl: string;
  createdBy: string | null;
  createdAt: string;
  expiresAt: string;
  /** When the share was revoked; null while it is live. */
  revokedAt: string | null;
}

/** A share reads, and only reads: metadata and requests with credentials always redacted. */
export interface SharedBinResponse {
  bin: {
    id: string;
    name: string | null;
    createdAt: string;
    expiresAt: string;
    requestCount: number;
  };
  share: { expiresAt: string };
}

export interface CreateBinResponse {
  id: string;
  name: string | null;
  captureUrl: string;
  dashboardUrl: string;
  /** Null for a workspace bin: access comes from the workspace role, so removing a person removes it. */
  managementToken: string | null;
  workspaceId: string | null;
  createdAt: string;
  expiresAt: string;
}

export interface BinMetadata {
  id: string;
  name: string | null;
  captureUrl: string;
  workspaceId: string | null;
  createdAt: string;
  expiresAt: string;
  requestCount: number;
  /** Custom capture response, or null when the bin answers with the default. */
  response: BinResponse | null;
}

export interface RequestSummary {
  id: string;
  method: string;
  path: string;
  contentType: string | null;
  sizeBytes: number;
  receivedAt: string;
}

export interface RequestListResponse {
  items: RequestSummary[];
  nextCursor: string | null;
}

/** One part of a multipart body. Binary parts have no `text`; sizes are always in bytes. */
export interface MultipartPart {
  name: string | null;
  filename: string | null;
  contentType: string | null;
  sizeBytes: number;
  headers: Record<string, string>;
  text: string | null;
  textTruncated: boolean;
}

export interface MultipartBody {
  parts: MultipartPart[];
  /** True when the body held more parts than are listed. */
  truncated: boolean;
}

export interface CapturedRequestBody {
  raw: string;
  encoding: 'utf8' | 'base64';
  parsed: unknown;
  isJson: boolean;
  sizeBytes: number;
  /** The parts of a multipart body, or null when the body is not (valid) multipart. */
  multipart: MultipartBody | null;
}

export interface CapturedRequestDetail {
  id: string;
  binId: string;
  method: string;
  path: string;
  query: Record<string, string[]>;
  headers: HeaderMap;
  headersRedacted: boolean;
  contentType: string | null;
  userAgent: string | null;
  body: CapturedRequestBody;
  receivedAt: string;
  source: { ip: string | null };
}

export interface ApiErrorBody {
  error: { code: string; message: string };
}
