import type { ReplayPlan } from '@requestbin/shared';

export {
  checkTarget,
  isAlreadyReplayed,
  planReplay,
  REPLAY_HEADER,
  ReplayError,
  type ReplayOptions,
  type ReplayPlan,
} from '@requestbin/shared';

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
