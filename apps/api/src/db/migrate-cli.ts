import { loadConfig } from '../config';
import { createDatabase, runMigrations } from './client';

const { DATABASE_URL } = loadConfig();
if (!DATABASE_URL) {
  console.error('DATABASE_URL is required to run migrations.');
  process.exit(1);
}
const { db, pool } = createDatabase(DATABASE_URL, { statementTimeoutMs: 0 });
await runMigrations(db);
await pool.end();
console.log('Migrations applied.');
