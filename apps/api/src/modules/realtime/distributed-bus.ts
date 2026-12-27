import type { RequestSummary } from '@requestbin/shared';
import type { BinEvent, EventBus } from './events';

/** A broadcast medium shared by every API instance, such as one PostgreSQL LISTEN/NOTIFY channel. */
export interface NotifyChannel {
  notify(payload: string): Promise<void>;
  /**
   * Starts listening. `onReconnect` fires after a lost connection came back, because notifications
   * sent in the meantime are gone. Resolves once listening has been attempted; resolves to a stop function.
   */
  listen(
    onMessage: (payload: string) => void,
    onReconnect: () => void,
  ): Promise<() => Promise<void>>;
}

export interface LinkOptions {
  /** Identifies this process, so it can ignore the notifications it sent itself. */
  instanceId: string;
  /** Reads the summary of a request that another instance captured. */
  resolveSummary: (binId: string, requestId: string) => Promise<RequestSummary | null>;
  onError?: (err: unknown, what: 'publish' | 'receive') => void;
  /** Messages waiting for their summary to be read before the link gives up and forces a resync. */
  maxPending?: number;
}

type WireType = 'request' | 'cleared' | 'deleted' | 'expired';

interface WireMessage {
  o: string;
  t: WireType;
  b: string;
  r?: string;
}

const TYPES = new Set<string>(['request', 'cleared', 'deleted', 'expired']);
/** Messages are references, a few dozen bytes. Anything bigger is not ours. */
const MAX_PAYLOAD_CHARS = 2000;
const MAX_FIELD_CHARS = 200;

const isField = (value: unknown): value is string =>
  typeof value === 'string' && value.length > 0 && value.length <= MAX_FIELD_CHARS;

function decode(payload: string): WireMessage | null {
  if (payload.length > MAX_PAYLOAD_CHARS) return null;
  let raw: unknown;
  try {
    raw = JSON.parse(payload);
  } catch {
    return null;
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null;
  const { o, t, b, r } = raw as Record<string, unknown>;
  if (!isField(o) || !isField(b) || typeof t !== 'string' || !TYPES.has(t)) return null;
  if (t === 'request' && !isField(r)) return null;
  return { o, t: t as WireType, b, ...(typeof r === 'string' && { r }) };
}

/**
 * Connects an in-process bus to the other API instances. A NOTIFY payload is capped at 8 kB and a
 * request summary can be larger, so only a reference travels and the receiving instance reads the
 * summary itself, and only when someone there is watching that bin.
 *
 * Notifications are handled one at a time, in order, so a `cleared` can never overtake the request
 * captured just before it. When the connection is lost or the backlog grows past `maxPending`,
 * events may be missing, so every local stream is closed: clients reconnect and resynchronise,
 * which is how they recover from any dropped connection anyway.
 */
export async function linkBus(
  bus: EventBus,
  channel: NotifyChannel,
  options: LinkOptions,
): Promise<() => Promise<void>> {
  const { instanceId, resolveSummary, onError, maxPending = 1000 } = options;
  let stopped = false;
  let pending = 0;
  let queue: Promise<void> = Promise.resolve();

  bus.setRemote((binId, event) => {
    if (stopped) return;
    const message: WireMessage = {
      o: instanceId,
      t: event.type,
      b: binId,
      ...(event.type === 'request' && { r: event.request.id }),
    };
    channel.notify(JSON.stringify(message)).catch((err: unknown) => onError?.(err, 'publish'));
  });

  async function toEvent(message: WireMessage): Promise<BinEvent | null> {
    if (message.t !== 'request') return { type: message.t };
    const request = await resolveSummary(message.b, message.r!);
    return request ? { type: 'request', request } : null;
  }

  const stopListening = await channel.listen(
    (payload) => {
      if (stopped) return;
      const message = decode(payload);
      if (!message || message.o === instanceId || bus.subscriberCount(message.b) === 0) return;
      if (pending >= maxPending) {
        bus.closeAll();
        return;
      }
      pending++;
      queue = queue.then(async () => {
        try {
          const event = await toEvent(message);
          if (event && !stopped) bus.publishLocal(message.b, event);
        } catch (err) {
          onError?.(err, 'receive');
        } finally {
          pending--;
        }
      });
    },
    () => bus.closeAll(),
  );

  return async () => {
    stopped = true;
    bus.setRemote(null);
    await stopListening();
  };
}
