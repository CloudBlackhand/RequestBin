import { beforeEach, describe, expect, it } from 'vitest';
import type { BinRecord, BinShareRecord, BinStore } from '../../src/modules/storage/types';
import { availableStoreKinds, createStore } from './stores';

const T0 = new Date('2026-12-24T18:00:00.000Z');
const at = (seconds: number) => new Date(T0.getTime() + seconds * 1000);

const bin = (id: string): BinRecord => ({
  id,
  name: null,
  managementTokenHash: 'h'.repeat(64),
  workspaceId: null,
  createdBy: null,
  createdAt: T0,
  expiresAt: at(3600),
  deletedAt: null,
  response: null,
});

const share = (id: string, binId: string, over: Partial<BinShareRecord> = {}): BinShareRecord => ({
  id,
  binId,
  tokenHash: `hash-of-${id}`,
  createdBy: null,
  createdAt: T0,
  expiresAt: at(7 * 86400),
  revokedAt: null,
  ...over,
});

describe.each(availableStoreKinds())('%s bin store shares', (kind) => {
  let store: BinStore;
  beforeEach(async () => {
    store = await createStore(kind);
  });

  it('finds a share by its token hash and not by another', async () => {
    await store.createBin(bin('bin_a'));
    await store.createShare(share('shr_1', 'bin_a'));
    expect((await store.getShareByTokenHash('hash-of-shr_1'))?.id).toBe('shr_1');
    expect(await store.getShareByTokenHash('hash-of-nope')).toBeNull();
  });

  it('lists the bin’s shares newest first, revoked ones included', async () => {
    await store.createBin(bin('bin_a'));
    await store.createShare(share('shr_old', 'bin_a', { createdAt: at(1) }));
    await store.createShare(share('shr_new', 'bin_a', { createdAt: at(2) }));
    await store.revokeShare('bin_a', 'shr_old', at(3));
    const items = await store.listShares('bin_a');
    expect(items.map((s) => s.id)).toEqual(['shr_new', 'shr_old']);
    expect(items.find((s) => s.id === 'shr_old')?.revokedAt).toEqual(at(3));
    expect(items.find((s) => s.id === 'shr_new')?.revokedAt).toBeNull();
    // Another bin's shares are not listed.
    expect(await store.listShares('bin_b')).toEqual([]);
  });

  it('revokes only a live share of that bin', async () => {
    await store.createBin(bin('bin_a'));
    await store.createBin(bin('bin_b'));
    await store.createShare(share('shr_1', 'bin_a'));
    // Wrong bin, wrong id, and a second revocation all say no.
    expect(await store.revokeShare('bin_b', 'shr_1', at(10))).toBe(false);
    expect(await store.revokeShare('bin_a', 'shr_nope', at(10))).toBe(false);
    expect(await store.revokeShare('bin_a', 'shr_1', at(10))).toBe(true);
    expect(await store.revokeShare('bin_a', 'shr_1', at(11))).toBe(false);
    expect((await store.getShareByTokenHash('hash-of-shr_1'))?.revokedAt).toEqual(at(10));
  });

  it('rejects two shares with the same token hash', async () => {
    await store.createBin(bin('bin_a'));
    await store.createShare(share('shr_1', 'bin_a'));
    await expect(
      store.createShare(share('shr_2', 'bin_a', { tokenHash: 'hash-of-shr_1' })),
    ).rejects.toThrow();
  });

  it('dies with the bin', async () => {
    await store.createBin(bin('bin_a'));
    await store.createShare(share('shr_1', 'bin_a'));
    await store.markBinDeleted('bin_a', at(5));
    await store.deleteExpired(at(6));
    expect(await store.getShareByTokenHash('hash-of-shr_1')).toBeNull();
    expect(await store.listShares('bin_a')).toEqual([]);
  });
});
