import type { RequestSummary } from '@requestbin/shared';
import { API_BASE_URL } from './api';

export type StreamEvent =
  | { type: 'ready' }
  | { type: 'request'; request: RequestSummary }
  | { type: 'cleared' }
  | { type: 'deleted' }
  | { type: 'expired' };

export interface ParsedSseMessage {
  event: string;
  data: string;
}

/** Incrementally splits an SSE byte stream into messages. Comment lines are ignored. */
export class SseParser {
  private buffer = '';

  push(chunk: string): ParsedSseMessage[] {
    this.buffer += chunk.replace(/\r\n/g, '\n');
    const messages: ParsedSseMessage[] = [];
    let sep: number;
    while ((sep = this.buffer.indexOf('\n\n')) !== -1) {
      const block = this.buffer.slice(0, sep);
      this.buffer = this.buffer.slice(sep + 2);
      let event = 'message';
      const data: string[] = [];
      for (const line of block.split('\n')) {
        if (line.startsWith(':')) continue;
        if (line.startsWith('event:')) event = line.slice(6).trim();
        else if (line.startsWith('data:')) data.push(line.slice(5).replace(/^ /, ''));
      }
      if (data.length || event !== 'message') messages.push({ event, data: data.join('\n') });
    }
    return messages;
  }
}

export function toStreamEvent(message: ParsedSseMessage): StreamEvent | null {
  switch (message.event) {
    case 'ready':
    case 'cleared':
    case 'deleted':
    case 'expired':
      return { type: message.event };
    case 'request':
      try {
        return { type: 'request', request: JSON.parse(message.data) as RequestSummary };
      } catch {
        return null;
      }
    default:
      return null;
  }
}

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
