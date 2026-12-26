import {
  openEventStream,
  pumpEventStream,
  SseParser,
  toStreamEvent,
  type StreamEvent,
} from '@requestbin/shared';
import { API_BASE_URL } from './api';

export { SseParser, toStreamEvent };
export { StreamIdleError } from '@requestbin/shared';
export type { ParsedSseMessage, StreamEvent } from '@requestbin/shared';

export class StreamError extends Error {
  constructor(
    readonly status: number,
    /** The `error.code` of the API response, when it sent one. */
    readonly code?: string,
  ) {
    super(`Stream failed (${status})`);
  }
}

/**
 * Connects once and resolves when the stream ends. The management token travels in
 * the Authorization header (fetch streaming instead of EventSource) so it never
 * appears in a URL.
 */
export async function readBinStream(
  binId: string,
  token: string,
  onEvent: (event: StreamEvent) => void,
  signal: AbortSignal,
): Promise<void> {
  const res = await openEventStream(
    `${API_BASE_URL}/api/v1/bins/${binId}/events`,
    { headers: { authorization: `Bearer ${token}`, accept: 'text/event-stream' } },
    signal,
  );
  if (!res.ok || !res.body) {
    const body = (await res.json().catch(() => null)) as { error?: { code?: unknown } } | null;
    const code = body?.error?.code;
    throw new StreamError(res.status, typeof code === 'string' ? code : undefined);
  }
  await pumpEventStream(res.body, onEvent, signal);
}
