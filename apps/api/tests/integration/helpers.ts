import type { FastifyInstance } from 'fastify';
import { buildApp } from '../../src/app';
import { loadConfig, type Config } from '../../src/config';
import type { TeamStore } from '../../src/modules/storage/team-types';
import type { BinStore } from '../../src/modules/storage/types';
import { createStore, createTeamStore, currentStoreKind } from './stores';
import type { CreateBinResponse } from '@requestbin/shared';

export function testConfig(overrides: Record<string, string> = {}): Config {
  return loadConfig({
    NODE_ENV: 'test',
    API_BASE_URL: 'http://api.test',
    PUBLIC_BASE_URL: 'http://web.test',
    ...overrides,
  });
}

export interface TestContext {
  app: FastifyInstance;
  store: BinStore;
  teamStore: TeamStore;
  clock: { now: Date };
}

export async function createTestApp(overrides: Record<string, string> = {}): Promise<TestContext> {
  const clock = { now: new Date('2026-12-24T18:00:00.000Z') };
  const store = await createStore(currentStoreKind());
  const teamStore = await createTeamStore(currentStoreKind());
  const app = await buildApp({
    config: testConfig({ PASSWORD_SCRYPT_LOG_N: '10', ...overrides }),
    store,
    teamStore,
    clock: () => clock.now,
  });
  return { app, store, teamStore, clock };
}

/** Builds an app whose store is wrapped by `wrap`, to inject failures and races. */
export async function createTestAppWithStore(
  wrap: (real: BinStore) => BinStore,
  overrides: Record<string, string> = {},
): Promise<TestContext> {
  const clock = { now: new Date('2026-12-24T18:00:00.000Z') };
  const store = wrap(await createStore(currentStoreKind()));
  const teamStore = await createTeamStore(currentStoreKind());
  const app = await buildApp({
    config: testConfig({ PASSWORD_SCRYPT_LOG_N: '10', ...overrides }),
    store,
    teamStore,
    clock: () => clock.now,
  });
  return { app, store, teamStore, clock };
}

export async function createBin(app: FastifyInstance, body: object = {}) {
  const res = await app.inject({ method: 'POST', url: '/api/v1/bins', payload: body });
  // Anonymous bins always come with a token; a workspace bin is made through `createWorkspaceBin`.
  const bin = res.json<CreateBinResponse & { managementToken: string }>();
  return { res, bin, auth: { authorization: `Bearer ${bin.managementToken}` } };
}
