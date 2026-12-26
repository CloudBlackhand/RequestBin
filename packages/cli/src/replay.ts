import { isSensitiveHeader, REDACTED_VALUE, type CapturedRequestDetail } from '@requestbin/shared';

/** Added to every replayed request so a second bin can tell it is not a fresh delivery. */
export const REPLAY_HEADER = 'x-requestbin-replay';

/** Headers the HTTP client must compute itself. */
const CLIENT_MANAGED_HEADERS = new Set([
  'host',
  'content-length',
  'connection',
  'keep-alive',
  'transfer-encoding',
  'upgrade',
  'te',
  'trailer',
  'proxy-connection',
  'accept-encoding',
]);

export class ReplayError extends Error {}

export interface ReplayOptions {
  /** Where to send the request. The captured sub-path and query are appended unless `exact`. */
  target: string;
  exact?: boolean;
  method?: string;
  headers?: Record<string, string>;
  data?: string;
  includeSensitive?: boolean;
}

export interface ReplayPlan {
  method: string;
  url: string;
  headers: [string, string][];
  body: Buffer | undefined;
  /** Credential headers that were captured but deliberately not sent. */
  skippedSensitive: string[];
}

export const isAlreadyReplayed = (detail: CapturedRequestDetail): boolean =>
  REPLAY_HEADER in detail.headers;

function parseTarget(target: string): URL {
  let url: URL;
  try {
    url = new URL(target);
  } catch {
    throw new ReplayError(
      `"${target}" is not a valid URL. Include the scheme, e.g. http://localhost:3000/hook.`,
    );
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new ReplayError(
      `Unsupported scheme "${url.protocol}". Only http and https targets are allowed.`,
    );
  }
  return url;
}

/** Validates a destination before any request is sent: http(s) only, and never the bin itself. */
export function checkTarget(targetUrl: string, captureUrl: string): URL {
  const target = parseTarget(targetUrl);
  const capture = new URL(captureUrl);
  const capturePath = capture.pathname.replace(/\/+$/, '');
  if (
    target.origin === capture.origin &&
    (target.pathname === capturePath || target.pathname.startsWith(`${capturePath}/`))
  ) {
    throw new ReplayError("The target is this bin's own capture URL, which would create a loop.");
  }

  return target;
}

export function planReplay(
  detail: CapturedRequestDetail,
  captureUrl: string,
  options: ReplayOptions,
): ReplayPlan {
  const target = checkTarget(options.target, captureUrl);

  const url = new URL(target);
  if (!options.exact) {
    const prefix = `/b/${detail.binId}`;
    const suffix = detail.path.startsWith(prefix) ? detail.path.slice(prefix.length) : '';
    url.pathname = `${target.pathname.replace(/\/+$/, '')}${suffix}` || '/';
    for (const [key, values] of Object.entries(detail.query)) {
      for (const value of values) url.searchParams.append(key, value);
    }
  }

  const method = (options.method ?? detail.method).toUpperCase();
  const skippedSensitive: string[] = [];
  const headers = new Map<string, string[]>();
  for (const [name, values] of Object.entries(detail.headers)) {
    const lower = name.toLowerCase();
    if (CLIENT_MANAGED_HEADERS.has(lower) || lower === REPLAY_HEADER) continue;
    const kept: string[] = [];
    for (const value of values) {
      const sensitive = isSensitiveHeader(lower) || value === REDACTED_VALUE;
      if (sensitive && !options.includeSensitive) {
        if (!skippedSensitive.includes(lower)) skippedSensitive.push(lower);
      } else if (value !== REDACTED_VALUE) kept.push(value);
    }
    if (kept.length) headers.set(lower, kept);
  }
  for (const [name, value] of Object.entries(options.headers ?? {})) {
    headers.set(name.toLowerCase(), [value]);
  }
  headers.set(REPLAY_HEADER, [detail.id]);

  let body: Buffer | undefined;
  if (options.data !== undefined) body = Buffer.from(options.data);
  else if (detail.body.sizeBytes > 0) {
    body = Buffer.from(detail.body.raw, detail.body.encoding === 'base64' ? 'base64' : 'utf8');
  }
  if (method === 'GET' || method === 'HEAD') body = undefined;

  return {
    method,
    url: url.toString(),
    headers: [...headers].flatMap(([name, values]) =>
      values.map((v): [string, string] => [name, v]),
    ),
    body,
    skippedSensitive,
  };
}

export interface ReplayResponse {
  status: number;
  statusText: string;
  headers: [string, string][];
  body: string;
  bodyTruncated: boolean;
  /** Every byte received before the cap cut the download short. */
  sizeBytes: number;
  /** True when the body is not printable text, so it must not be written to a terminal. */
  bodyBinary: boolean;
  durationMs: number;
}

export type ReplayOutcome =
  { ok: true; response: ReplayResponse } | { ok: false; error: string; durationMs: number };

const MAX_RESPONSE_BYTES = 64 * 1024;

const TEXTUAL_TYPES =
  /^(text\/|application\/(json|[^;]+\+json|xml|[^;]+\+xml|x-www-form-urlencoded|javascript|yaml|x-yaml))/i;
const BINARY_TYPES = /^(image\/|audio\/|video\/)|application\/(octet-stream|pdf|zip|gzip)/i;

/** NULs or a binary content type mark a body as unprintable; anything else is worth decoding. */
export function looksBinary(contentType: string | undefined, bytes: Buffer): boolean {
  if (bytes.subarray(0, Math.min(bytes.length, 512)).includes(0)) return true;
  const type = contentType?.split(';', 1)[0]?.trim().toLowerCase() ?? '';
  if (!type) return false;
  if (BINARY_TYPES.test(type)) return true;
  // Unknown types are not printed either: when unsure, do not write control bytes to a terminal.
  return !TEXTUAL_TYPES.test(type);
}

function describeFailure(err: unknown, timeoutMs: number): string {
  if (err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError')) {
    return `Timed out after ${timeoutMs} ms.`;
  }
  const cause = err instanceof Error ? err.cause : undefined;
  const detail =
    cause instanceof Error ? ((cause as NodeJS.ErrnoException).code ?? cause.message) : '';
  return `Could not connect${detail ? ` (${detail})` : ''}.`;
}

/** Sends the plan. Redirects are reported, never followed, so the destination stays what the user chose. */
export async function sendReplay(
  plan: ReplayPlan,
  { timeoutMs, signal }: { timeoutMs: number; signal?: AbortSignal },
): Promise<ReplayOutcome> {
  const started = performance.now();
  const headers = new Headers();
  for (const [name, value] of plan.headers) headers.append(name, value);
  try {
    const res = await fetch(plan.url, {
      method: plan.method,
      headers,
      body: plan.body,
      redirect: 'manual',
      signal: signal
        ? AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)])
        : AbortSignal.timeout(timeoutMs),
    });
    const chunks: Buffer[] = [];
    let received = 0;
    let truncated = false;
    let kept: Buffer = Buffer.alloc(0);
    const reader = res.body?.getReader();
    while (reader) {
      const { done, value } = await reader.read();
      if (done) break;
      received += value.length;
      chunks.push(Buffer.from(value));
      if (received > MAX_RESPONSE_BYTES) {
        truncated = true;
        await reader.cancel();
        break;
      }
    }
    kept = Buffer.concat(chunks).subarray(0, MAX_RESPONSE_BYTES);
    return {
      ok: true,
      response: {
        status: res.status,
        statusText: res.statusText,
        headers: [...res.headers],
        body: kept.toString('utf8'),
        bodyTruncated: truncated,
        sizeBytes: received,
        bodyBinary: looksBinary(res.headers.get('content-type') ?? undefined, kept),
        durationMs: Math.round(performance.now() - started),
      },
    };
  } catch (err) {
    return {
      ok: false,
      error: describeFailure(err, timeoutMs),
      durationMs: Math.round(performance.now() - started),
    };
  }
}
