export interface SseEvent {
  event: string;
  data: unknown;
}

/** Opens a bin's live stream over a real socket and reads it event by event. */
export async function openStream(baseUrl: string, binId: string, headers: Record<string, string>) {
  const abort = new AbortController();
  const res = await fetch(`${baseUrl}/api/v1/bins/${binId}/events`, {
    headers,
    signal: abort.signal,
  });
  const reader = res.body?.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  const events: SseEvent[] = [];

  async function next(timeoutMs = 5000): Promise<SseEvent> {
    for (;;) {
      const sep = buffer.indexOf('\n\n');
      if (sep !== -1) {
        const block = buffer.slice(0, sep);
        buffer = buffer.slice(sep + 2);
        const event = /^event: (.+)$/m.exec(block)?.[1];
        const data = /^data: (.+)$/m.exec(block)?.[1];
        if (!event) continue;
        const parsed = { event, data: data ? (JSON.parse(data) as unknown) : null };
        events.push(parsed);
        return parsed;
      }
      const chunk = await Promise.race([
        reader!.read(),
        new Promise<never>((_, rej) => setTimeout(() => rej(new Error('SSE timeout')), timeoutMs)),
      ]);
      if (chunk.done) throw new Error('stream ended');
      buffer += decoder.decode(chunk.value, { stream: true });
    }
  }
  return { res, next, close: () => abort.abort(), events };
}
