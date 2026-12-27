import type { PGlite } from '@electric-sql/pglite';
import type { NotifyChannel } from '../../src/modules/realtime/distributed-bus';
import { NOTIFY_CHANNEL } from '../../src/modules/realtime/pg-notify-channel';

/** The same LISTEN/NOTIFY contract over an in-process PGlite, so two instances can be tested without a server. */
export function pgliteChannel(db: PGlite): NotifyChannel {
  return {
    async notify(payload) {
      await db.query('select pg_notify($1, $2)', [NOTIFY_CHANNEL, payload]);
    },
    async listen(onMessage) {
      const unlisten = await db.listen(NOTIFY_CHANNEL, onMessage);
      return async () => {
        await unlisten();
      };
    },
  };
}
