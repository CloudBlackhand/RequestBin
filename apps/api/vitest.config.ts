import { defineConfig } from 'vitest/config';

const integration = ['tests/integration/**/*.test.ts'];
const storeContract = 'tests/integration/store-contract.test.ts';

const storeProject = (name: string) => ({
  extends: true as const,
  test: {
    name,
    include: integration,
    exclude: [storeContract],
    env: { TEST_STORE: name },
    testTimeout: 30_000,
    hookTimeout: 60_000,
  },
});

export default defineConfig({
  test: {
    // Test files share one PostgreSQL database and TRUNCATE it between tests, so files
    // running side by side deadlock and clobber each other's rows.
    fileParallelism: !process.env.TEST_DATABASE_URL,
    projects: [
      {
        extends: true,
        test: {
          name: 'memory',
          include: ['tests/unit/**/*.test.ts', ...integration],
          env: { TEST_STORE: 'memory' },
          testTimeout: 30_000,
          hookTimeout: 60_000,
        },
      },
      storeProject('pglite'),
      ...(process.env.TEST_DATABASE_URL ? [storeProject('pg')] : []),
    ],
  },
});
