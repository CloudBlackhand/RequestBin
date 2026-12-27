import type { NotifyChannel } from '../../src/modules/realtime/distributed-bus';

/** A stand-in for one PostgreSQL channel: every notification reaches every listener, the sender included. */
export function hub() {
  const members = new Set<{ onMessage: (p: string) => void; onReconnect: () => void }>();
  const sent: string[] = [];
  return {
    sent,
    channel(): NotifyChannel {
      return {
        async notify(payload) {
          sent.push(payload);
          for (const m of [...members]) queueMicrotask(() => m.onMessage(payload));
        },
        async listen(onMessage, onReconnect) {
          const member = { onMessage, onReconnect };
          members.add(member);
          return async () => void members.delete(member);
        },
      };
    },
    dropAll: () => members.forEach((m) => m.onReconnect()),
    inject: (payload: string) => members.forEach((m) => m.onMessage(payload)),
  };
}
