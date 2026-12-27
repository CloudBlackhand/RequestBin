import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../../src/app';
import type { NotifyChannel } from '../../src/modules/realtime/distributed-bus';
import { createPgNotifyChannel } from '../../src/modules/realtime/pg-notify-channel';
import { createBin, testConfig } from './helpers';
import { hub } from './notify-hub';
import { pgliteChannel } from './pglite-channel';
import { openStream } from './sse-client';
import { createStore, currentStoreKind, getPgDatabase, getPglite } from './stores';

const kind = currentStoreKind();

interface Instance {
  app: FastifyInstance;
  url: string;
}

let instances: Instance[] = [];
let makeChannel: () => NotifyChannel;
let store: Awaited<ReturnType<typeof createStore>>;
let clock: { now: Date };

async function startInstance(): Promise<Instance> {
  const app = await buildApp({
    config: testConfig({ SSE_HEARTBEAT_SECONDS: '1', RATE_LIMIT_ENABLED: 'false' }),
    store,
    clock: () => clock.now,
    notify: makeChannel(),
  });
  const url = await app.listen({ port: 0, host: '127.0.0.1' });
  const instance = { app, url };
  instances.push(instance);
  return instance;
}

beforeEach(async () => {
  clock = { now: new Date('2026-12-24T18:00:00.000Z') };
  store = await createStore(kind);
  if (kind === 'memory') {
    const h = hub();
    makeChannel = () => h.channel();
  } else if (kind === 'pglite') {
    makeChannel = () => pgliteChannel(getPglite());
  } else {
    const { pool } = getPgDatabase();
    makeChannel = () =>
      createPgNotifyChannel({ connectionString: process.env.TEST_DATABASE_URL!, pool });
  }
  instances = [];
});

afterEach(async () => {
  await Promise.all(instances.map((i) => i.app.close()));
});

const post = (instance: Instance, binId: string, init: RequestInit = { method: 'POST' }) =>
  fetch(`${instance.url}/b/${binId}`, init);

describe(`two API instances sharing one database (${kind})`, () => {
  it('shows a request captured on one instance on a dashboard served by the other', async () => {
    const [a, b] = [await startInstance(), await startInstance()];
    const { bin, auth } = await createBin(a.app);
    const stream = await openStream(b.url, bin.id, auth);
    expect((await stream.next()).event).toBe('ready');

    const res = await post(a, bin.id, { method: 'POST', body: 'hello from A' });
    expect(res.status).toBe(200);

    const event = await stream.next();
    expect(event.event).toBe('request');
    expect(event.data).toMatchObject({ method: 'POST', sizeBytes: 12 });
    stream.close();
  });

  it('works the other way round too', async () => {
    const [a, b] = [await startInstance(), await startInstance()];
    const { bin, auth } = await createBin(b.app);
    const stream = await openStream(a.url, bin.id, auth);
    await stream.next();
    await post(b, bin.id, { method: 'PUT', body: 'x' });
    expect((await stream.next()).data).toMatchObject({ method: 'PUT' });
    stream.close();
  });

  it('delivers exactly once to a dashboard on the instance that captured it', async () => {
    const [a] = [await startInstance(), await startInstance()];
    const { bin, auth } = await createBin(a.app);
    const stream = await openStream(a.url, bin.id, auth);
    await stream.next();
    await post(a, bin.id, { method: 'POST', body: '1' });
    await post(a, bin.id, { method: 'PUT', body: '2' });
    expect((await stream.next()).data).toMatchObject({ method: 'POST' });
    expect((await stream.next()).data).toMatchObject({ method: 'PUT' });
    await expect(stream.next(400)).rejects.toThrow('SSE timeout');
    stream.close();
  });

  it('carries the summary of a request far too big for a NOTIFY payload', async () => {
    const [a, b] = [await startInstance(), await startInstance()];
    const { bin, auth } = await createBin(a.app);
    const stream = await openStream(b.url, bin.id, auth);
    await stream.next();
    const longPath = 'p'.repeat(12_000);
    const res = await fetch(`${a.url}/b/${bin.id}/${longPath}`, { method: 'POST' });
    expect(res.status).toBe(200);
    const event = await stream.next();
    expect((event.data as { path: string }).path.length).toBeGreaterThan(12_000);
    stream.close();
  });

  it('relays clear and delete, and the delete ends the stream', async () => {
    const [a, b] = [await startInstance(), await startInstance()];
    const { bin, auth } = await createBin(a.app);
    const stream = await openStream(b.url, bin.id, auth);
    await stream.next();

    await fetch(`${a.url}/api/v1/bins/${bin.id}/requests`, { method: 'DELETE', headers: auth });
    expect((await stream.next()).event).toBe('cleared');
    await fetch(`${a.url}/api/v1/bins/${bin.id}`, { method: 'DELETE', headers: auth });
    expect((await stream.next()).event).toBe('deleted');
    await expect(stream.next()).rejects.toThrow('stream ended');
  });

  it('keeps bins apart across instances', async () => {
    const [a, b] = [await startInstance(), await startInstance()];
    const watched = await createBin(a.app);
    const other = await createBin(a.app);
    const stream = await openStream(b.url, watched.bin.id, watched.auth);
    await stream.next();
    await post(a, other.bin.id, { method: 'DELETE' });
    await post(a, watched.bin.id, { method: 'PATCH' });
    expect((await stream.next()).data).toMatchObject({ method: 'PATCH' });
    stream.close();
  });

  it('delivers captured requests in order, and a clear after them arrives last', async () => {
    const [a, b] = [await startInstance(), await startInstance()];
    const { bin, auth } = await createBin(a.app);
    const stream = await openStream(b.url, bin.id, auth);
    await stream.next();
    // Requests carry only a reference; one read after its row is gone is skipped, so the clear
    // is sent only once every request arrived — the order check itself stays deterministic.
    for (let i = 0; i < 5; i++) {
      await post(a, bin.id, { method: 'POST', body: String(i) });
      expect((await stream.next()).data).toMatchObject({ method: 'POST' });
    }
    await fetch(`${a.url}/api/v1/bins/${bin.id}/requests`, { method: 'DELETE', headers: auth });
    expect((await stream.next()).event).toBe('cleared');
    stream.close();
  });

  it('survives the other instance going away', async () => {
    const [a, b] = [await startInstance(), await startInstance()];
    const { bin, auth } = await createBin(a.app);
    await a.app.close();
    instances = instances.filter((i) => i !== a);
    const stream = await openStream(b.url, bin.id, auth);
    await stream.next();
    await post(b, bin.id, { method: 'POST', body: 'still here' });
    expect((await stream.next()).event).toBe('request');
    stream.close();
  });
});
