import { z } from 'zod';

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
});
export type CreateBinInput = z.infer<typeof createBinInputSchema>;

export const listRequestsQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(50),
  cursor: z.string().min(1).max(200).optional(),
});

export interface CreateBinResponse {
  id: string;
  name: string | null;
  captureUrl: string;
  dashboardUrl: string;
  managementToken: string;
  createdAt: string;
  expiresAt: string;
}

export interface BinMetadata {
  id: string;
  name: string | null;
  captureUrl: string;
  createdAt: string;
  expiresAt: string;
  requestCount: number;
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

export interface CapturedRequestBody {
  raw: string;
  encoding: 'utf8' | 'base64';
  parsed: unknown;
  isJson: boolean;
  sizeBytes: number;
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
