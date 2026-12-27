import { buildApp } from './app';
import { loadConfig } from './config';
import { createDatabase, runMigrations } from './db/client';
import { InMemoryStore } from './modules/storage/in-memory-store';
import { createPgNotifyChannel } from './modules/realtime/pg-notify-channel';
import { PostgresStore } from './modules/storage/postgres-store';
import { startRetentionCleanup } from './modules/storage/retention-cleanup';

async function main() {
  const config = loadConfig();
  if (config.DATABASE_URL && config.AUTO_MIGRATE) {
    const migrator = createDatabase(config.DATABASE_URL, { statementTimeoutMs: 0 });
    try {
      await runMigrations(migrator.db);
    } finally {
      await migrator.pool.end();
    }
  }
  const database = config.DATABASE_URL ? createDatabase(config.DATABASE_URL) : null;

  const store = database ? new PostgresStore(database.db) : new InMemoryStore();
  const notify =
    database && config.DATABASE_URL && config.EVENT_BUS !== 'memory'
      ? createPgNotifyChannel({ connectionString: config.DATABASE_URL, pool: database.pool })
      : undefined;
  const app = await buildApp({ config, store, notify });
  if (!database)
    app.log.warn('DATABASE_URL not set: using in-memory storage, data is lost on restart');

  const stopCleanup = startRetentionCleanup(
    store,
    config.CLEANUP_INTERVAL_SECONDS,
    () => new Date(),
    app.log,
    config.BIN_TOMBSTONE_SECONDS,
  );
  let shuttingDown = false;
  const shutdown = async () => {
    if (shuttingDown) return;
    shuttingDown = true;
    stopCleanup();
    try {
      await app.close();
      await database?.pool.end();
      process.exit(0);
    } catch (err) {
      console.error(err instanceof Error ? err.message : err);
      process.exit(1);
    }
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
  await app.listen({ port: config.PORT, host: config.HOST });
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
