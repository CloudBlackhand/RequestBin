import type { FastifyInstance } from 'fastify';
import { buildApp } from '../../src/app';
import { loadConfig, type Config } from '../../src/config';
import type { BinStore } from '../../src/modules/storage/types';
import { createStore, currentStoreKind } from './stores';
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
  clock: { now: Date };
}

export async function createTestApp(overrides: Record<string, string> = {}): Promise<TestContext> {
  const clock = { now: new Date('2026-12-24T18:00:00.000Z') };
  const store = await createStore(currentStoreKind());
  const app = await buildApp({ config: testConfig(overrides), store, clock: () => clock.now });
  return { app, store, clock };
}

/** Builds an app whose store is wrapped by `wrap`, to inject failures and races. */
export async function createTestAppWithStore(
  wrap: (real: BinStore) => BinStore,
  overrides: Record<string, string> = {},
): Promise<TestContext> {
  const clock = { now: new Date('2026-12-24T18:00:00.000Z') };
  const store = wrap(await createStore(currentStoreKind()));
  const app = await buildApp({ config: testConfig(overrides), store, clock: () => clock.now });
  return { app, store, clock };
}

export async function createBin(app: FastifyInstance, body: object = {}) {
  const res = await app.inject({ method: 'POST', url: '/api/v1/bins', payload: body });
  const bin = res.json<CreateBinResponse>();
  return { res, bin, auth: { authorization: `Bearer ${bin.managementToken}` } };
}
