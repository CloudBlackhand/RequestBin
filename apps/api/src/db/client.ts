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

export function createDatabase(databaseUrl: string) {
  const pool = new pg.Pool({ connectionString: databaseUrl, max: 10 });
  const db = drizzle(pool, { schema });
  return { db, pool };
}

export async function runMigrations(db: ReturnType<typeof createDatabase>['db']) {
  await migrate(db, { migrationsFolder: MIGRATIONS_FOLDER });
}
