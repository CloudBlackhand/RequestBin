import type { RequestSummary } from './index';

export type StreamEvent =
  | { type: 'ready'; heartbeatSeconds?: number }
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
    case 'ready': {
      try {
        const { heartbeatSeconds } = JSON.parse(message.data) as { heartbeatSeconds?: unknown };
        if (typeof heartbeatSeconds === 'number' && heartbeatSeconds > 0) {
          return { type: 'ready', heartbeatSeconds };
        }
      } catch {
        /* a ready event without details is still a ready event */
      }
      return { type: 'ready' };
    }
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

/** The server accepted the connection but never answered. */
export class StreamConnectError extends Error {
  constructor() {
    super('The server did not answer in time.');
  }
}

/**
 * Opens an SSE connection. If the response headers do not arrive within `timeoutMs` the attempt
 * is abandoned with StreamConnectError; once they do, the timer is gone and only `signal` (and
 * the idle watchdog in pumpEventStream) can end the stream.
 */
export async function openEventStream(
  url: string,
  init: Omit<RequestInit, 'signal'>,
  signal: AbortSignal,
  timeoutMs = 30_000,
): Promise<Response> {
  const attempt = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    attempt.abort();
  }, timeoutMs);
  try {
    return await fetch(url, { ...init, signal: AbortSignal.any([signal, attempt.signal]) });
  } catch (err) {
    if (timedOut) throw new StreamConnectError();
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

/** The stream went quiet for longer than the server's heartbeat allows, so it is presumed dead. */
export class StreamIdleError extends Error {
  constructor() {
    super('The event stream went quiet.');
  }
}

const DEFAULT_IDLE_MS = 90_000;

/**
 * Reads an SSE response body until it ends. Resolves on a clean end or an abort, rejects with
 * StreamIdleError when nothing (not even a ping) arrives within the idle limit, which starts as
 * `idleMs` and follows the heartbeat the server announces in its `ready` event.
 */
export async function pumpEventStream(
  body: ReadableStream<Uint8Array>,
  onEvent: (event: StreamEvent) => void,
  signal: AbortSignal,
  options: { idleMs?: number } = {},
): Promise<void> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  const parser = new SseParser();
  let idleMs = options.idleMs ?? DEFAULT_IDLE_MS;
  let idle = false;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const stop = () => void reader.cancel().catch(() => undefined);
  const arm = () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      idle = true;
      stop();
    }, idleMs);
  };

  // Aborting the fetch alone can leave a pending read() hanging, so the reader is cancelled too.
  signal.addEventListener('abort', stop, { once: true });
  if (signal.aborted) stop();
  arm();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (idle) throw new StreamIdleError();
      if (done) return;
      arm();
      for (const message of parser.push(decoder.decode(value, { stream: true }))) {
        const event = toStreamEvent(message);
        if (!event) continue;
        if (event.type === 'ready' && event.heartbeatSeconds) {
          idleMs = Math.max(event.heartbeatSeconds * 3000, 5000);
          arm();
        }
        onEvent(event);
      }
    }
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', stop);
  }
}
