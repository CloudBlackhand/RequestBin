import { PGlite } from '@electric-sql/pglite';
import { sql } from 'drizzle-orm';
import { drizzle as drizzlePglite } from 'drizzle-orm/pglite';
import { migrate as migratePglite } from 'drizzle-orm/pglite/migrator';
import { createDatabase, MIGRATIONS_FOLDER, runMigrations } from '../../src/db/client';
import * as schema from '../../src/db/schema';
import { InMemoryStore } from '../../src/modules/storage/in-memory-store';
import { PostgresStore, type Database } from '../../src/modules/storage/postgres-store';
import { InMemoryTeamStore } from '../../src/modules/storage/in-memory-team-store';
import { PostgresTeamStore } from '../../src/modules/storage/postgres-team-store';
import type { TeamStore } from '../../src/modules/storage/team-types';
import type { BinStore } from '../../src/modules/storage/types';

export type StoreKind = 'memory' | 'pglite' | 'pg';

let pglite: Database | undefined;
let rawPglite: PGlite | undefined;
let pgDatabase: ReturnType<typeof createDatabase> | undefined;

async function resetTables(db: Database) {
  await db.execute(sql`TRUNCATE TABLE bins, users, workspaces CASCADE`);
}

export async function createStore(kind: StoreKind): Promise<BinStore> {
  if (kind === 'memory') return new InMemoryStore();
  if (kind === 'pglite') {
    if (!pglite) {
      rawPglite = new PGlite();
      const db = drizzlePglite(rawPglite, { schema });
      await migratePglite(db, { migrationsFolder: MIGRATIONS_FOLDER });
      pglite = db;
    }
    await resetTables(pglite);
    return new PostgresStore(pglite);
  }
  const url = process.env.TEST_DATABASE_URL;
  if (!url) throw new Error('TEST_DATABASE_URL is required for the pg store');
  if (!pgDatabase) {
    pgDatabase = createDatabase(url);
    await runMigrations(pgDatabase.db);
  }
  await resetTables(pgDatabase.db);
  return new PostgresStore(pgDatabase.db);
}

/** A team store on the same database as `createStore(kind)`, emptied. */
export async function createTeamStore(kind: StoreKind): Promise<TeamStore> {
  if (kind === 'memory') return new InMemoryTeamStore();
  await createStore(kind);
  return new PostgresTeamStore(kind === 'pglite' ? pglite! : pgDatabase!.db);
}

/** The PGlite behind the pglite store. Call createStore('pglite') first. */
export function getPglite(): PGlite {
  if (!rawPglite) throw new Error('createStore(pglite) has not run yet');
  return rawPglite;
}

/** The database behind the pg store. Call createStore('pg') first. */
export function getPgDatabase(): ReturnType<typeof createDatabase> {
  if (!pgDatabase) throw new Error('createStore(pg) has not run yet');
  return pgDatabase;
}

export const currentStoreKind = (): StoreKind => (process.env.TEST_STORE as StoreKind) ?? 'memory';

export const availableStoreKinds = (): StoreKind[] => [
  'memory',
  'pglite',
  ...(process.env.TEST_DATABASE_URL ? (['pg'] as const) : []),
];
