import { beforeEach, describe, expect, it } from 'vitest';
import { createRequestIdFactory } from '../../src/lib/security';
import {
  BinGoneError,
  type BinRecord,
  type BinStore,
  type CapturedRequestRecord,
} from '../../src/modules/storage/types';
import { availableStoreKinds, createStore } from './stores';

const limits = (maxRequests: number, maxBytes = Number.MAX_SAFE_INTEGER) => ({
  maxRequests,
  maxBytes,
});

const T0 = new Date('2026-12-24T18:00:00.000Z');
const newId = createRequestIdFactory();

const bin = (id: string, overrides: Partial<BinRecord> = {}): BinRecord => ({
  id,
  name: null,
  managementTokenHash: 'h'.repeat(64),
  workspaceId: null,
  createdBy: null,
  createdAt: T0,
  expiresAt: new Date(T0.getTime() + 3600_000),
  deletedAt: null,
  response: null,
  ...overrides,
});

const request = (
  binId: string,
  overrides: Partial<CapturedRequestRecord> = {},
): CapturedRequestRecord => ({
  id: newId(),
  binId,
  method: 'POST',
  path: `/b/${binId}`,
  query: { a: ['1', '2'] },
  headers: { 'content-type': ['application/json'], 'x-multi': ['a', 'b'] },
  contentType: 'application/json',
  bodyRaw: '{"k":"ação ✓"}',
  bodyEncoding: 'utf8',
  bodyParsedJson: { k: 'ação ✓' },
  bodyIsJson: true,
  bodySizeBytes: 16,
  sourceIp: '203.0.113.10',
  userAgent: 'curl/8.7.1',
  receivedAt: T0,
  ...overrides,
});

describe.each(availableStoreKinds())('BinStore contract (%s)', (kind) => {
  let store: BinStore;
  beforeEach(async () => {
    store = await createStore(kind);
    await store.createBin(bin('bin_a'));
    await store.createBin(bin('bin_b'));
  });

  it('round-trips bins', async () => {
    expect(await store.getBin('bin_a')).toEqual(bin('bin_a'));
    expect(await store.getBin('missing')).toBeNull();
  });

  it('round-trips a captured request without losing data', async () => {
    const r = request('bin_a');
    await store.addRequest(r, limits(100));
    expect(await store.getRequest('bin_a', r.id)).toEqual(r);
    expect(await store.getRequest('bin_b', r.id)).toBeNull();
  });

  it('refuses a request for a bin that no longer exists', async () => {
    await expect(store.addRequest(request('bin_gone'), limits(100))).rejects.toBeInstanceOf(
      BinGoneError,
    );
    await store.deleteExpired(new Date(T0.getTime() + 10 * 3600_000));
    await expect(store.addRequest(request('bin_a'), limits(100))).rejects.toBeInstanceOf(
      BinGoneError,
    );
  });

  it('keeps retention exact when many requests arrive at the same time', async () => {
    const all = Array.from({ length: 30 }, () => request('bin_a'));
    await Promise.all(all.map((r) => store.addRequest(r, limits(5))));
    expect(await store.countRequests('bin_a')).toBe(5);
    const kept = (await store.listRequests('bin_a', { limit: 10 })).items.map((r) => r.id);
    const newest = all
      .map((r) => r.id)
      .sort()
      .reverse()
      .slice(0, 5);
    expect(kept).toEqual(newest);
  });

  it('keeps the byte cap exact under concurrent writes', async () => {
    const all = Array.from({ length: 20 }, () => request('bin_a', { bodySizeBytes: 100 }));
    await Promise.all(all.map((r) => store.addRequest(r, limits(1000, 450))));
    expect(await store.countRequests('bin_a')).toBe(4);
  });

  it('round-trips non-JSON, empty and null-valued bodies', async () => {
    const text = request('bin_a', { bodyParsedJson: null, bodyIsJson: false, bodyRaw: 'plain' });
    const jsonNull = request('bin_a', { bodyRaw: 'null', bodyParsedJson: null, bodyIsJson: true });
    const scalar = request('bin_a', { bodyRaw: '"s"', bodyParsedJson: 's', bodyIsJson: true });
    for (const r of [text, jsonNull, scalar]) await store.addRequest(r, limits(100));
    for (const r of [text, jsonNull, scalar]) {
      expect(await store.getRequest('bin_a', r.id)).toEqual(r);
    }
  });

  it('preserves hostile-looking keys in query and headers', async () => {
    const query = JSON.parse('{"__proto__":["x"],"constructor":["y"]}') as Record<string, string[]>;
    const r = request('bin_a', { query });
    await store.addRequest(r, limits(100));
    const stored = await store.getRequest('bin_a', r.id);
    expect(JSON.stringify(stored?.query)).toBe(JSON.stringify(query));
  });

  it('lists newest first with stable cursor pagination', async () => {
    const all = Array.from({ length: 5 }, () => request('bin_a'));
    for (const r of all) await store.addRequest(r, limits(100));
    const expected = all.map((r) => r.id).reverse();

    const p1 = await store.listRequests('bin_a', { limit: 2 });
    expect(p1.items.map((r) => r.id)).toEqual(expected.slice(0, 2));
    const p2 = await store.listRequests('bin_a', { limit: 2, beforeId: p1.nextAfterId! });
    expect(p2.items.map((r) => r.id)).toEqual(expected.slice(2, 4));
    const p3 = await store.listRequests('bin_a', { limit: 2, beforeId: p2.nextAfterId! });
    expect(p3.items.map((r) => r.id)).toEqual(expected.slice(4));
    expect(p3.nextAfterId).toBeNull();
  });

  it('returns no cursor when the page is exactly full', async () => {
    for (let i = 0; i < 2; i++) await store.addRequest(request('bin_a'), limits(100));
    expect((await store.listRequests('bin_a', { limit: 2 })).nextAfterId).toBeNull();
  });

  it('isolates bins and keeps only the newest N requests', async () => {
    const mine = Array.from({ length: 5 }, () => request('bin_a'));
    for (const r of mine) await store.addRequest(r, limits(3));
    await store.addRequest(request('bin_b'), limits(3));
    expect(await store.countRequests('bin_a')).toBe(3);
    expect(await store.countRequests('bin_b')).toBe(1);
    const kept = (await store.listRequests('bin_a', { limit: 10 })).items.map((r) => r.id);
    expect(kept).toEqual(
      mine
        .slice(2)
        .map((r) => r.id)
        .reverse(),
    );
  });

  it('evicts the oldest requests once the retained bytes exceed the cap, always keeping the newest', async () => {
    const sized = (n: number) => request('bin_a', { bodySizeBytes: n });
    const [a, b, c] = [sized(40), sized(40), sized(40)];
    for (const r of [a, b, c]) await store.addRequest(r, limits(100, 100));
    const kept = (await store.listRequests('bin_a', { limit: 10 })).items.map((r) => r.id);
    expect(kept).toEqual([c.id, b.id]);

    const huge = sized(500);
    await store.addRequest(huge, limits(100, 100));
    expect((await store.listRequests('bin_a', { limit: 10 })).items.map((r) => r.id)).toEqual([
      huge.id,
    ]);
    const other = request('bin_b', { bodySizeBytes: 90 });
    await store.addRequest(other, limits(100, 100));
    expect(await store.countRequests('bin_b')).toBe(1);
  });

  it('clears one bin only and reports how many were removed', async () => {
    await store.addRequest(request('bin_a'), limits(100));
    await store.addRequest(request('bin_a'), limits(100));
    await store.addRequest(request('bin_b'), limits(100));
    expect(await store.clearRequests('bin_a')).toBe(2);
    expect(await store.countRequests('bin_a')).toBe(0);
    expect(await store.countRequests('bin_b')).toBe(1);
  });

  it('soft-deletes a bin, dropping its requests but keeping the record', async () => {
    await store.addRequest(request('bin_a'), limits(100));
    await store.markBinDeleted('bin_a', T0);
    expect((await store.getBin('bin_a'))?.deletedAt).toEqual(T0);
    expect(await store.countRequests('bin_a')).toBe(0);
  });

  it('deleteExpired treats its argument as a cutoff for both expiry and deletion', async () => {
    await store.createBin(bin('bin_old', { expiresAt: new Date(T0.getTime() - 1000) }));
    await store.markBinDeleted('bin_b', T0);
    expect(await store.deleteExpired(new Date(T0.getTime() - 5000))).toBe(0);
    expect(await store.getBin('bin_old')).not.toBeNull();
    expect(await store.getBin('bin_b')).not.toBeNull();
  });

  it('deleteExpired removes expired and deleted bins with their requests', async () => {
    await store.createBin(bin('bin_old', { expiresAt: new Date(T0.getTime() - 1000) }));
    await store.addRequest(request('bin_old'), limits(100));
    await store.markBinDeleted('bin_b', T0);
    expect(await store.deleteExpired(T0)).toBe(2);
    expect(await store.getBin('bin_old')).toBeNull();
    expect(await store.getBin('bin_b')).toBeNull();
    expect(await store.getBin('bin_a')).not.toBeNull();
    expect(await store.countRequests('bin_old')).toBe(0);
  });
});
