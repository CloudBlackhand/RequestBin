import { beforeEach, describe, expect, it } from 'vitest';
import { createRequestIdFactory } from '../../src/lib/security';
import type { TeamStore } from '../../src/modules/storage/team-types';
import type { BinRecord, BinStore, CapturedRequestRecord } from '../../src/modules/storage/types';
import { availableStoreKinds, createStore, createTeamStore } from './stores';

const T0 = new Date('2026-12-24T18:00:00.000Z');
const at = (seconds: number) => new Date(T0.getTime() + seconds * 1000);
const newId = createRequestIdFactory();

const bin = (id: string, over: Partial<BinRecord> = {}): BinRecord => ({
  id,
  name: null,
  managementTokenHash: 'h'.repeat(64),
  workspaceId: null,
  createdBy: null,
  createdAt: T0,
  expiresAt: at(3600),
  deletedAt: null,
  response: null,
  ...over,
});

const request = (binId: string): CapturedRequestRecord => ({
  id: newId(),
  binId,
  method: 'POST',
  path: `/b/${binId}`,
  query: {},
  headers: {},
  contentType: null,
  bodyRaw: '',
  bodyEncoding: 'utf8',
  bodyParsedJson: null,
  bodyIsJson: false,
  bodySizeBytes: 0,
  sourceIp: null,
  userAgent: null,
  receivedAt: T0,
});

const limits = { maxRequests: 100, maxBytes: 1_000_000 };

describe.each(availableStoreKinds())('BinStore contract: workspace bins (%s)', (kind) => {
  let store: BinStore;
  let team: TeamStore;

  beforeEach(async () => {
    store = await createStore(kind);
    team = await createTeamStore(kind);
    await team.createUser({
      id: 'usr_a',
      email: 'a@example.com',
      name: 'A',
      passwordHash: 'x',
      createdAt: T0,
    });
    for (const id of ['wsp_1', 'wsp_2']) {
      await team.createWorkspace({ id, name: id, retentionSeconds: null, createdAt: T0 }, 'usr_a');
    }
  });

  it('round-trips the workspace, the creator and a bin without a management token', async () => {
    await store.createBin(
      bin('bin_w', { workspaceId: 'wsp_1', createdBy: 'usr_a', managementTokenHash: null }),
    );
    expect(await store.getBin('bin_w')).toMatchObject({
      workspaceId: 'wsp_1',
      createdBy: 'usr_a',
      managementTokenHash: null,
    });
    await store.createBin(bin('bin_anon'));
    expect(await store.getBin('bin_anon')).toMatchObject({ workspaceId: null, createdBy: null });
  });

  it('lists the live bins of one workspace, newest first, in pages', async () => {
    await store.createBin(bin('bin_old', { workspaceId: 'wsp_1', createdAt: at(1) }));
    await store.createBin(bin('bin_mid', { workspaceId: 'wsp_1', createdAt: at(2) }));
    await store.createBin(bin('bin_new', { workspaceId: 'wsp_1', createdAt: at(3) }));
    await store.createBin(bin('bin_gone', { workspaceId: 'wsp_1', createdAt: at(4) }));
    await store.markBinDeleted('bin_gone', at(5));
    await store.createBin(bin('bin_other', { workspaceId: 'wsp_2', createdAt: at(6) }));
    await store.createBin(bin('bin_anon', { createdAt: at(7) }));

    const all = await store.listWorkspaceBins('wsp_1', { limit: 10, offset: 0 });
    expect(all.map((b) => b.id)).toEqual(['bin_new', 'bin_mid', 'bin_old']);
    const page = await store.listWorkspaceBins('wsp_1', { limit: 2, offset: 1 });
    expect(page.map((b) => b.id)).toEqual(['bin_mid', 'bin_old']);
    expect(await store.listWorkspaceBins('wsp_none', { limit: 10, offset: 0 })).toEqual([]);
  });

  it('deletes every bin of a workspace with its requests, and nothing else', async () => {
    await store.createBin(bin('bin_1', { workspaceId: 'wsp_1' }));
    await store.createBin(bin('bin_2', { workspaceId: 'wsp_1' }));
    await store.createBin(bin('bin_other', { workspaceId: 'wsp_2' }));
    await store.createBin(bin('bin_anon'));
    for (const id of ['bin_1', 'bin_other']) await store.addRequest(request(id), limits);

    const removed = await store.deleteWorkspaceBins('wsp_1');
    expect([...removed].sort()).toEqual(['bin_1', 'bin_2']);
    expect(await store.getBin('bin_1')).toBeNull();
    expect(await store.countRequests('bin_1')).toBe(0);
    expect(await store.getBin('bin_other')).not.toBeNull();
    expect(await store.countRequests('bin_other')).toBe(1);
    expect(await store.getBin('bin_anon')).not.toBeNull();
  });

  it('purges only the workspace bins created before the cutoff, however alive', async () => {
    await store.createBin(bin('bin_old_live', { workspaceId: 'wsp_1', createdAt: at(1) }));
    await store.createBin(
      bin('bin_old_gone', { workspaceId: 'wsp_1', createdAt: at(2), deletedAt: at(3) }),
    );
    await store.createBin(bin('bin_young', { workspaceId: 'wsp_1', createdAt: at(100) }));
    await store.createBin(bin('bin_other', { workspaceId: 'wsp_2', createdAt: at(1) }));
    await store.createBin(bin('bin_anon', { createdAt: at(1) }));
    await store.addRequest(request('bin_old_live'), limits);

    const removed = await store.purgeWorkspaceBinsBefore('wsp_1', at(50));
    expect([...removed].sort()).toEqual(['bin_old_gone', 'bin_old_live']);
    expect(await store.getBin('bin_old_live')).toBeNull();
    expect(await store.countRequests('bin_old_live')).toBe(0);
    expect(await store.getBin('bin_young')).not.toBeNull();
    expect(await store.getBin('bin_other')).not.toBeNull();
    expect(await store.getBin('bin_anon')).not.toBeNull();
    // Running it again is a no-op, so instances racing the same cleanup do no harm.
    expect(await store.purgeWorkspaceBinsBefore('wsp_1', at(50))).toEqual([]);
  });
});
