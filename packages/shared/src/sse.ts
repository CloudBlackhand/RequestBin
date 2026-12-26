import type { RequestSummary } from './index';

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
