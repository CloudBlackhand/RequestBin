import pg from 'pg';
import type { NotifyChannel } from './distributed-bus';

export const NOTIFY_CHANNEL = 'requestbin_events';

export interface PgNotifyOptions {
  connectionString: string;
  /** Used to send notifications, so they share the pool's timeouts and error handling. */
  pool: pg.Pool;
  onError?: (err: Error) => void;
  /** First and longest wait between attempts to get a lost listening connection back. */
  reconnectMinMs?: number;
  reconnectMaxMs?: number;
  /** How often an idle listening connection is checked, to notice one that died silently. */
  pingIntervalMs?: number;
}

const redact = (message: string) => message.replace(/\b\w+:\/\/\S+/g, '[url]');

/**
 * LISTEN/NOTIFY over one dedicated connection per instance. A pooled connection cannot be used to
 * listen: it would be handed out to queries and its subscription lost on release.
 *
 * Notifications are sent one at a time, each one committed before the next is sent. PostgreSQL
 * delivers notifications in commit order, so receivers see this instance's events in the order they
 * were published — without this, pooled connections could reorder them.
 */
export function createPgNotifyChannel(options: PgNotifyOptions): NotifyChannel {
  const {
    connectionString,
    pool,
    onError = (err) => console.error('realtime link error:', redact(err.message)),
    reconnectMinMs = 1000,
    reconnectMaxMs = 15_000,
    pingIntervalMs = 30_000,
  } = options;

  let sending: Promise<unknown> = Promise.resolve();

  return {
    notify(payload) {
      const sent = sending.then(() =>
        pool.query('select pg_notify($1, $2)', [NOTIFY_CHANNEL, payload]),
      );
      // A failed notification must not jam the queue, but the caller still gets the rejection.
      sending = sent.catch(() => undefined);
      return sent.then(() => undefined);
    },

    async listen(onMessage, onReconnect) {
      let stopped = false;
      let client: pg.Client | null = null;
      let retryTimer: NodeJS.Timeout | undefined;
      let pingTimer: NodeJS.Timeout | undefined;
      let delay = reconnectMinMs;

      const lost = (lostClient: pg.Client) => {
        if (client !== lostClient) return;
        client = null;
        clearInterval(pingTimer);
        lostClient.removeAllListeners();
        lostClient.on('error', () => undefined);
        lostClient.end().catch(() => undefined);
        if (!stopped) schedule();
      };

      async function connect(): Promise<boolean> {
        const next = new pg.Client({
          connectionString,
          keepAlive: true,
          connectionTimeoutMillis: 5000,
          query_timeout: 5000,
          application_name: 'requestbin-listen',
        });
        next.on('error', (err) => {
          onError(err);
          lost(next);
        });
        next.on('end', () => lost(next));
        next.on('notification', (msg) => {
          if (msg.channel === NOTIFY_CHANNEL && msg.payload) onMessage(msg.payload);
        });
        try {
          await next.connect();
          await next.query(`LISTEN ${NOTIFY_CHANNEL}`);
        } catch (err) {
          onError(err instanceof Error ? err : new Error('could not start listening'));
          next.removeAllListeners();
          next.on('error', () => undefined);
          next.end().catch(() => undefined);
          return false;
        }
        if (stopped) {
          next.removeAllListeners();
          next.end().catch(() => undefined);
          return false;
        }
        client = next;
        delay = reconnectMinMs;
        pingTimer = setInterval(() => {
          next.query('select 1').catch((err: unknown) => {
            onError(err instanceof Error ? err : new Error('ping failed'));
            lost(next);
          });
        }, pingIntervalMs);
        pingTimer.unref();
        return true;
      }

      function schedule() {
        retryTimer = setTimeout(async () => {
          if (stopped) return;
          if (await connect()) onReconnect();
          else if (!stopped) {
            delay = Math.min(delay * 2, reconnectMaxMs);
            schedule();
          }
        }, delay);
        retryTimer.unref();
      }

      if (!(await connect())) schedule();

      return async () => {
        stopped = true;
        clearTimeout(retryTimer);
        clearInterval(pingTimer);
        const current = client;
        client = null;
        if (current) {
          current.removeAllListeners();
          current.on('error', () => undefined);
          await current.end().catch(() => undefined);
        }
      };
    },
  };
}
