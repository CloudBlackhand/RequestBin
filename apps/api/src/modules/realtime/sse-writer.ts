/** The part of a ServerResponse the writer needs. */
export interface SseSink {
  write(chunk: string): boolean;
  readonly writableLength: number;
  destroy(): void;
}

export interface SseWriter {
  event(name: string, data: unknown): void;
  comment(text: string): void;
  retry(ms: number): void;
  /** Stops all further writes without treating it as an overflow. */
  close(): void;
}

/**
 * Writes SSE frames and drops the client when the bytes it has not read pile up past
 * `maxBufferedBytes` (memory per stalled client stays below that plus one frame). Without this, a client that keeps the connection open but stops reading would
 * make the server hold every event for it in memory.
 */
export function createSseWriter(
  sink: SseSink,
  maxBufferedBytes: number,
  onOverflow: () => void,
): SseWriter {
  let closed = false;
  const write = (frame: string) => {
    if (closed) return;
    // Judge what the client has not read yet, before adding this frame: a healthy client may
    // receive a single event larger than the allowance, and must not be dropped for it.
    if (sink.writableLength > maxBufferedBytes) {
      closed = true;
      sink.destroy();
      onOverflow();
      return;
    }
    sink.write(frame);
  };
  return {
    event: (name, data) => write(`event: ${name}\ndata: ${JSON.stringify(data)}\n\n`),
    comment: (text) => write(`: ${text}\n\n`),
    retry: (ms) => write(`retry: ${ms}\n\n`),
    close: () => {
      closed = true;
    },
  };
}
