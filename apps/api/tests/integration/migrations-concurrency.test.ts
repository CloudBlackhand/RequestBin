import { readFileSync } from 'node:fs';
import path from 'node:path';
import pg from 'pg';
import { describe, expect, it } from 'vitest';
import { createDatabase, MIGRATIONS_FOLDER, runMigrations } from '../../src/db/client';
import { currentStoreKind } from './stores';

const withDatabase = (url: string, name: string) => {
  const u = new URL(url);
  u.pathname = `/${name}`;
  return u.toString();
};

/** Starting several API instances at once must not make them fight over the migrations. */
describe.runIf(currentStoreKind() === 'pg')(
  'migrations started by several instances at once',
  () => {
    it('apply once, and every instance succeeds', async () => {
      const adminUrl = process.env.TEST_DATABASE_URL!;
      const name = `rb_mig_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
      const admin = new pg.Client({ connectionString: adminUrl });
      await admin.connect();
      await admin.query(`CREATE DATABASE ${name}`);
      const instances = Array.from({ length: 6 }, () =>
        createDatabase(withDatabase(adminUrl, name), { statementTimeoutMs: 0 }),
      );
      try {
        const results = await Promise.allSettled(instances.map((i) => runMigrations(i.db)));
        const failures = results.flatMap((r) =>
          r.status === 'rejected' ? [String(r.reason)] : [],
        );
        expect(failures).toEqual([]);

        const journal = JSON.parse(
          readFileSync(path.join(MIGRATIONS_FOLDER, 'meta', '_journal.json'), 'utf8'),
        ) as { entries: unknown[] };
        const applied = await instances[0]!.pool.query(
          'select count(*)::int as n from drizzle.__drizzle_migrations',
        );
        expect(applied.rows[0].n).toBe(journal.entries.length);
        const tables = await instances[0]!.pool.query(
          "select table_name from information_schema.tables where table_schema = 'public' order by 1",
        );
        expect(tables.rows.map((r: { table_name: string }) => r.table_name)).toEqual(
          expect.arrayContaining(['bins', 'captured_requests']),
        );
      } finally {
        await Promise.all(instances.map((i) => i.pool.end()));
        await admin.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
        await admin.end();
      }
    }, 60_000);
  },
);
