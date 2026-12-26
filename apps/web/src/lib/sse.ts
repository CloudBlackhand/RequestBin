import { SseParser, toStreamEvent, type StreamEvent } from '@requestbin/shared';
import { API_BASE_URL } from './api';

export { SseParser, toStreamEvent };
export type { ParsedSseMessage, StreamEvent } from '@requestbin/shared';

export class StreamError extends Error {
  constructor(readonly status: number) {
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
  const res = await fetch(`${API_BASE_URL}/api/v1/bins/${binId}/events`, {
    headers: { authorization: `Bearer ${token}`, accept: 'text/event-stream' },
    signal,
  });
  if (!res.ok || !res.body) throw new StreamError(res.status);
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  const parser = new SseParser();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return;
    for (const message of parser.push(decoder.decode(value, { stream: true }))) {
      const event = toStreamEvent(message);
      if (event) onEvent(event);
    }
  }
}
