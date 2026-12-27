import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import pg from 'pg';
import * as schema from './schema';

const here = path.dirname(fileURLToPath(import.meta.url));

export const MIGRATIONS_FOLDER =
  [path.resolve(here, '../drizzle'), path.resolve(here, '../../drizzle')].find((p) =>
    existsSync(path.join(p, 'meta', '_journal.json')),
  ) ?? path.resolve(process.cwd(), 'drizzle');

export interface DatabaseOptions {
  /** Longest a single statement may run. 0 disables the limit, which migrations need. */
  statementTimeoutMs?: number;
  /** Called for errors on idle connections (for example when the database restarts). */
  onError?: (err: Error) => void;
}

const defaultOnError = (err: Error) =>
  // The message is logged on its own: connection errors can echo the connection string.
  console.error('database connection error:', err.message.replace(/\b\w+:\/\/\S+/g, '[url]'));

export function createDatabase(databaseUrl: string, options: DatabaseOptions = {}) {
  const statementTimeoutMs = options.statementTimeoutMs ?? 15_000;
  const pool = new pg.Pool({
    connectionString: databaseUrl,
    max: 10,
    connectionTimeoutMillis: 5000,
    idleTimeoutMillis: 30_000,
    keepAlive: true,
    ...(statementTimeoutMs > 0 && {
      statement_timeout: statementTimeoutMs,
      query_timeout: statementTimeoutMs + 5000,
    }),
  });
  // Without a listener, an error on an idle client is an unhandled 'error' event and kills the process.
  pool.on('error', options.onError ?? defaultOnError);
  const db = drizzle(pool, { schema });
  return { db, pool };
}

/** Arbitrary but fixed: every instance must ask for the same lock. */
const MIGRATION_LOCK_KEY = 726_194_001;

/**
 * Applies pending migrations. Instances that start together queue on a session-level advisory lock
 * instead of all running the same DDL at once; the ones that wait find nothing left to apply.
 */
export async function runMigrations(db: ReturnType<typeof createDatabase>['db']) {
  // The lock belongs to a connection, so migrations must run on the very connection that took it.
  const client = await db.$client.connect();
  try {
    await client.query('select pg_advisory_lock($1)', [MIGRATION_LOCK_KEY]);
    try {
      await migrate(drizzle(client, { schema }), { migrationsFolder: MIGRATIONS_FOLDER });
    } finally {
      await client.query('select pg_advisory_unlock($1)', [MIGRATION_LOCK_KEY]);
    }
  } finally {
    client.release();
  }
}
