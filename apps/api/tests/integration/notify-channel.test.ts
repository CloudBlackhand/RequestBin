import { describe, expect, it, vi } from 'vitest';
import type { NotifyChannel } from '../../src/modules/realtime/distributed-bus';
import { createPgNotifyChannel } from '../../src/modules/realtime/pg-notify-channel';
import { createStore, currentStoreKind, getPglite, getPgDatabase } from './stores';
import { pgliteChannel } from './pglite-channel';

const kind = currentStoreKind();

const until = async (probe: () => boolean, ms = 8000) => {
  const deadline = Date.now() + ms;
  while (!probe() && Date.now() < deadline) await new Promise((r) => setTimeout(r, 25));
  return probe();
};

async function channelFor(): Promise<{ make: () => NotifyChannel; ready: () => Promise<void> }> {
  if (kind === 'pglite') {
    await createStore('pglite');
    return { make: () => pgliteChannel(getPglite()), ready: async () => undefined };
  }
  await createStore('pg');
  const { pool } = getPgDatabase();
  return {
    make: () =>
      createPgNotifyChannel({
        connectionString: process.env.TEST_DATABASE_URL!,
        pool,
        onError: () => undefined,
        reconnectMinMs: 50,
        reconnectMaxMs: 200,
        pingIntervalMs: 200,
      }),
    ready: async () => undefined,
  };
}

describe.runIf(kind === 'pglite' || kind === 'pg')(`notify channel contract (${kind})`, () => {
  it('delivers every notification to every listener, in order', async () => {
    const { make } = await channelFor();
    const a = make();
    const b = make();
    const gotA: string[] = [];
    const gotB: string[] = [];
    const stopA = await a.listen((p) => gotA.push(p), vi.fn());
    const stopB = await b.listen((p) => gotB.push(p), vi.fn());

    for (const n of ['one', 'two', 'three']) await a.notify(n);
    expect(await until(() => gotA.length === 3 && gotB.length === 3)).toBe(true);
    expect(gotA).toEqual(['one', 'two', 'three']);
    expect(gotB).toEqual(['one', 'two', 'three']);
    await stopA();
    await stopB();
  });

  it('keeps the order even when notifications are fired without waiting, as the event bus does', async () => {
    const { make } = await channelFor();
    const channel = make();
    const got: string[] = [];
    const stop = await channel.listen((p) => got.push(p), vi.fn());
    const count = 20;
    const expected = Array.from({ length: count }, (_, i) => `n${i}`);
    await Promise.all(expected.map((n) => channel.notify(n)));
    expect(await until(() => got.length === count)).toBe(true);
    expect(got).toEqual(expected);
    await stop();
  });

  it('carries payloads close to the NOTIFY limit and keeps unicode intact', async () => {
    const { make } = await channelFor();
    const channel = make();
    const got: string[] = [];
    const stop = await channel.listen((p) => got.push(p), vi.fn());
    const big = 'x'.repeat(7000);
    const accents = 'ação ✓ 日本語';
    await channel.notify(big);
    await channel.notify(accents);
    expect(await until(() => got.length === 2)).toBe(true);
    expect(got).toEqual([big, accents]);
    await stop();
  });

  it('stops delivering after the stop function is called', async () => {
    const { make } = await channelFor();
    const channel = make();
    const got: string[] = [];
    const stop = await channel.listen((p) => got.push(p), vi.fn());
    await channel.notify('before');
    expect(await until(() => got.length === 1)).toBe(true);
    await stop();
    await channel.notify('after');
    await new Promise((r) => setTimeout(r, 300));
    expect(got).toEqual(['before']);
  });
});

describe.runIf(kind === 'pg')('PostgreSQL listener resilience', () => {
  it('reconnects after its connection is terminated and tells the bus', async () => {
    const { make } = await channelFor();
    const { pool } = getPgDatabase();
    const channel = make();
    const got: string[] = [];
    const onReconnect = vi.fn();
    const stop = await channel.listen((p) => got.push(p), onReconnect);

    await channel.notify('first');
    expect(await until(() => got.length === 1)).toBe(true);

    await pool.query(
      "select pg_terminate_backend(pid) from pg_stat_activity where application_name = 'requestbin-listen' and pid <> pg_backend_pid()",
    );
    expect(await until(() => onReconnect.mock.calls.length > 0)).toBe(true);

    await channel.notify('second');
    expect(await until(() => got.length === 2)).toBe(true);
    expect(got).toEqual(['first', 'second']);
    await stop();
  });

  it('keeps retrying while the database is unreachable instead of failing', async () => {
    const { pool } = getPgDatabase();
    const errors: Error[] = [];
    const channel = createPgNotifyChannel({
      connectionString: 'postgres://nobody:secret@127.0.0.1:1/none',
      pool,
      onError: (e) => errors.push(e),
      reconnectMinMs: 20,
      reconnectMaxMs: 40,
    });
    const stop = await channel.listen(vi.fn(), vi.fn());
    expect(await until(() => errors.length >= 3, 3000)).toBe(true);
    await stop();
    const count = errors.length;
    await new Promise((r) => setTimeout(r, 200));
    expect(errors.length).toBe(count);
  });
});
