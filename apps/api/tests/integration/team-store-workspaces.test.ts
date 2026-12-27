import { beforeEach, describe, expect, it } from 'vitest';
import {
  EmailTakenError,
  type ApiKeyRecord,
  type AuditEntryRecord,
  type InviteRecord,
  type TeamStore,
  type UserRecord,
  type WorkspaceRecord,
} from '../../src/modules/storage/team-types';
import { availableStoreKinds, createTeamStore } from './stores';

const T0 = new Date('2026-12-24T18:00:00.000Z');
const later = (seconds: number) => new Date(T0.getTime() + seconds * 1000);

const user = (id: string, email = `${id}@example.com`): UserRecord => ({
  id,
  email,
  name: `User ${id}`,
  passwordHash: 'scrypt$10$8$1$salt$hash',
  createdAt: T0,
});

const workspace = (id: string, name = `Workspace ${id}`): WorkspaceRecord => ({
  id,
  name,
  retentionSeconds: null,
  createdAt: T0,
});

const invite = (
  id: string,
  workspaceId: string,
  over: Partial<InviteRecord> = {},
): InviteRecord => ({
  id,
  workspaceId,
  tokenHash: `hash_${id}`.padEnd(64, '0'),
  role: 'member',
  email: null,
  createdBy: 'usr_a',
  createdAt: T0,
  expiresAt: later(3600),
  usedAt: null,
  usedBy: null,
  revokedAt: null,
  ...over,
});

const apiKey = (
  id: string,
  workspaceId: string,
  over: Partial<ApiKeyRecord> = {},
): ApiKeyRecord => ({
  id,
  workspaceId,
  name: `Key ${id}`,
  role: 'member',
  tokenHash: `keyhash_${id}`.padEnd(64, '0'),
  createdBy: 'usr_a',
  createdAt: T0,
  expiresAt: null,
  revokedAt: null,
  ...over,
});

const auditEntry = (
  id: string,
  workspaceId: string,
  over: Partial<AuditEntryRecord> = {},
): AuditEntryRecord => ({
  id,
  workspaceId,
  actorType: 'user',
  actorId: 'usr_a',
  actorLabel: 'usr_a@example.com',
  action: 'sign-in',
  targetType: null,
  targetId: null,
  targetLabel: null,
  details: null,
  createdAt: T0,
  ...over,
});

describe.each(availableStoreKinds())('TeamStore contract: workspaces (%s)', (kind) => {
  let store: TeamStore;
  beforeEach(async () => {
    store = await createTeamStore(kind);
    for (const id of ['usr_a', 'usr_b', 'usr_c']) await store.createUser(user(id));
  });

  describe('workspaces and members', () => {
    it('creates a workspace with its owner and reads it back', async () => {
      await store.createWorkspace(workspace('wsp_1'), 'usr_a');
      expect(await store.getWorkspace('wsp_1')).toEqual(workspace('wsp_1'));
      expect(await store.getRole('wsp_1', 'usr_a')).toBe('owner');
      expect(await store.getRole('wsp_1', 'usr_b')).toBeNull();
      expect(await store.getWorkspace('wsp_nope')).toBeNull();
    });

    it('creates the first user together with their workspace', async () => {
      const fresh = await createTeamStore(kind);
      expect(await fresh.createFirstUser(user('usr_first'), workspace('wsp_first'))).toBe(true);
      expect(await fresh.getRole('wsp_first', 'usr_first')).toBe('owner');
      expect(await fresh.createFirstUser(user('usr_x'), workspace('wsp_x'))).toBe(false);
      expect(await fresh.getWorkspace('wsp_x')).toBeNull();
    });

    it('lists the workspaces a user belongs to, with their role', async () => {
      await store.createWorkspace(workspace('wsp_1'), 'usr_a');
      await store.createWorkspace(workspace('wsp_2'), 'usr_b');
      await store.createInvite(invite('inv_1', 'wsp_2', { role: 'viewer' }));
      expect(await store.acceptInvite('inv_1', T0, { userId: 'usr_a' })).toBe('ok');

      const mine = await store.listWorkspacesForUser('usr_a');
      expect(mine.map((m) => [m.workspace.id, m.role]).sort()).toEqual([
        ['wsp_1', 'owner'],
        ['wsp_2', 'viewer'],
      ]);
      expect(await store.listWorkspacesForUser('usr_c')).toEqual([]);
    });

    it('lists members with their account details', async () => {
      await store.createWorkspace(workspace('wsp_1'), 'usr_a');
      await store.createInvite(invite('inv_1', 'wsp_1', { role: 'admin' }));
      await store.acceptInvite('inv_1', later(60), { userId: 'usr_b' });
      const members = await store.listMembers('wsp_1');
      expect(members.map((m) => [m.userId, m.role, m.email])).toEqual([
        ['usr_a', 'owner', 'usr_a@example.com'],
        ['usr_b', 'admin', 'usr_b@example.com'],
      ]);
      expect(members[1]!.joinedAt).toEqual(later(60));
    });

    it('renames and deletes a workspace, taking members and invites with it', async () => {
      await store.createWorkspace(workspace('wsp_1'), 'usr_a');
      await store.createInvite(invite('inv_1', 'wsp_1'));
      await store.renameWorkspace('wsp_1', 'Renamed');
      expect((await store.getWorkspace('wsp_1'))?.name).toBe('Renamed');
      await store.deleteWorkspace('wsp_1');
      expect(await store.getWorkspace('wsp_1')).toBeNull();
      expect(await store.getRole('wsp_1', 'usr_a')).toBeNull();
      expect(await store.getInviteByTokenHash(invite('inv_1', 'wsp_1').tokenHash)).toBeNull();
      expect(await store.getUserById('usr_a')).not.toBeNull();
    });

    describe('roles', () => {
      beforeEach(async () => {
        await store.createWorkspace(workspace('wsp_1'), 'usr_a');
        await store.createInvite(invite('inv_1', 'wsp_1', { role: 'member' }));
        await store.acceptInvite('inv_1', T0, { userId: 'usr_b' });
      });

      it('changes a role', async () => {
        expect(await store.setMemberRole('wsp_1', 'usr_b', 'admin')).toBe('ok');
        expect(await store.getRole('wsp_1', 'usr_b')).toBe('admin');
        expect(await store.setMemberRole('wsp_1', 'usr_c', 'admin')).toBe('not-member');
      });

      it('refuses to demote or remove the only owner', async () => {
        expect(await store.setMemberRole('wsp_1', 'usr_a', 'admin')).toBe('last-owner');
        expect(await store.removeMember('wsp_1', 'usr_a')).toBe('last-owner');
        expect(await store.getRole('wsp_1', 'usr_a')).toBe('owner');
      });

      it('allows the last owner to be replaced once there is another', async () => {
        expect(await store.setMemberRole('wsp_1', 'usr_b', 'owner')).toBe('ok');
        expect(await store.setMemberRole('wsp_1', 'usr_a', 'member')).toBe('ok');
        expect(await store.removeMember('wsp_1', 'usr_b')).toBe('last-owner');
      });

      it('removes a member', async () => {
        expect(await store.removeMember('wsp_1', 'usr_b')).toBe('ok');
        expect(await store.getRole('wsp_1', 'usr_b')).toBeNull();
        expect(await store.removeMember('wsp_1', 'usr_b')).toBe('not-member');
      });

      it('keeps an owner when two owners demote themselves at the same moment', async () => {
        await store.setMemberRole('wsp_1', 'usr_b', 'owner');
        const results = await Promise.all([
          store.setMemberRole('wsp_1', 'usr_a', 'viewer'),
          store.setMemberRole('wsp_1', 'usr_b', 'viewer'),
        ]);
        expect([...results].sort()).toEqual(['last-owner', 'ok']);
        const roles = (await store.listMembers('wsp_1')).map((m) => m.role);
        expect(roles.filter((r) => r === 'owner')).toHaveLength(1);
      });

      it('keeps an owner when two owners remove each other at the same moment', async () => {
        await store.setMemberRole('wsp_1', 'usr_b', 'owner');
        const results = await Promise.all([
          store.removeMember('wsp_1', 'usr_a'),
          store.removeMember('wsp_1', 'usr_b'),
        ]);
        expect([...results].sort()).toEqual(['last-owner', 'ok']);
        expect(await store.listMembers('wsp_1')).toHaveLength(1);
      });
    });
  });

  describe('invites', () => {
    beforeEach(async () => {
      await store.createWorkspace(workspace('wsp_1'), 'usr_a');
      await store.createWorkspace(workspace('wsp_2'), 'usr_b');
    });

    it('finds an invite by its token hash', async () => {
      const inv = invite('inv_1', 'wsp_1', { email: 'new@example.com', role: 'viewer' });
      await store.createInvite(inv);
      expect(await store.getInviteByTokenHash(inv.tokenHash)).toEqual(inv);
      expect(await store.getInviteByTokenHash('f'.repeat(64))).toBeNull();
    });

    it('lists only pending invites of one workspace, newest first', async () => {
      await store.createInvite(invite('inv_old', 'wsp_1', { createdAt: later(1) }));
      await store.createInvite(invite('inv_new', 'wsp_1', { createdAt: later(2) }));
      await store.createInvite(invite('inv_exp', 'wsp_1', { expiresAt: later(10) }));
      await store.createInvite(invite('inv_rev', 'wsp_1', { revokedAt: later(5) }));
      await store.createInvite(invite('inv_used', 'wsp_1', { usedAt: later(5), usedBy: 'usr_c' }));
      await store.createInvite(invite('inv_other', 'wsp_2'));
      const pending = await store.listPendingInvites('wsp_1', later(60));
      expect(pending.map((i) => i.id)).toEqual(['inv_new', 'inv_old']);
    });

    it('revokes an invite of that workspace only', async () => {
      await store.createInvite(invite('inv_1', 'wsp_1'));
      expect(await store.revokeInvite('wsp_2', 'inv_1', later(5))).toBe(false);
      expect(await store.revokeInvite('wsp_1', 'inv_1', later(5))).toBe(true);
      expect(await store.revokeInvite('wsp_1', 'inv_1', later(6))).toBe(false);
      expect(await store.acceptInvite('inv_1', later(7), { userId: 'usr_c' })).toBe('unavailable');
    });

    it('lets an existing user join, once', async () => {
      await store.createInvite(invite('inv_1', 'wsp_1', { role: 'admin' }));
      expect(await store.acceptInvite('inv_1', later(5), { userId: 'usr_c' })).toBe('ok');
      expect(await store.getRole('wsp_1', 'usr_c')).toBe('admin');
      expect(await store.acceptInvite('inv_1', later(6), { userId: 'usr_b' })).toBe('unavailable');
      expect(await store.getRole('wsp_1', 'usr_b')).toBeNull();
      const used = await store.getInviteByTokenHash(invite('inv_1', 'wsp_1').tokenHash);
      expect(used).toMatchObject({ usedAt: later(5), usedBy: 'usr_c' });
    });

    it('refuses an expired invite', async () => {
      await store.createInvite(invite('inv_1', 'wsp_1', { expiresAt: later(10) }));
      expect(await store.acceptInvite('inv_1', later(10), { userId: 'usr_c' })).toBe('unavailable');
      expect(await store.getRole('wsp_1', 'usr_c')).toBeNull();
    });

    it('does not use up an invite for someone who is already a member', async () => {
      await store.createInvite(invite('inv_1', 'wsp_1'));
      expect(await store.acceptInvite('inv_1', later(5), { userId: 'usr_a' })).toBe(
        'already-member',
      );
      expect(await store.getRole('wsp_1', 'usr_a')).toBe('owner');
      expect(await store.acceptInvite('inv_1', later(6), { userId: 'usr_c' })).toBe('ok');
    });

    it('creates the account and the membership together for a new user', async () => {
      await store.createInvite(invite('inv_1', 'wsp_1', { role: 'viewer' }));
      expect(await store.acceptInvite('inv_1', later(5), { newUser: user('usr_new') })).toBe('ok');
      expect(await store.getUserById('usr_new')).not.toBeNull();
      expect(await store.getRole('wsp_1', 'usr_new')).toBe('viewer');
    });

    it('leaves the invite and the install untouched when the e-mail is taken', async () => {
      await store.createInvite(invite('inv_1', 'wsp_1'));
      await expect(
        store.acceptInvite('inv_1', later(5), { newUser: user('usr_dup', 'usr_a@example.com') }),
      ).rejects.toBeInstanceOf(EmailTakenError);
      expect(await store.getUserById('usr_dup')).toBeNull();
      expect(await store.acceptInvite('inv_1', later(6), { userId: 'usr_c' })).toBe('ok');
    });

    it('lets exactly one of several simultaneous accepts win', async () => {
      await store.createInvite(invite('inv_1', 'wsp_1'));
      const people = ['usr_b', 'usr_c'];
      for (let i = 0; i < 4; i++) await store.createUser(user(`usr_x${i}`));
      const everyone = [...people, 'usr_x0', 'usr_x1', 'usr_x2', 'usr_x3'];
      const results = await Promise.all(
        everyone.map((userId) => store.acceptInvite('inv_1', later(5), { userId })),
      );
      expect(results.filter((r) => r === 'ok')).toHaveLength(1);
      const joined = (await store.listMembers('wsp_1')).filter((m) => m.role === 'member');
      expect(joined).toHaveLength(1);
    });
  });

  describe('API keys', () => {
    beforeEach(async () => {
      await store.createWorkspace(workspace('wsp_1'), 'usr_a');
      await store.createWorkspace(workspace('wsp_2'), 'usr_b');
    });

    it('finds a key by its token hash, with everything but the secret', async () => {
      const k = apiKey('key_1', 'wsp_1');
      await store.createApiKey(k);
      expect(await store.getApiKeyByTokenHash(k.tokenHash)).toEqual(k);
      expect(await store.getApiKeyByTokenHash('f'.repeat(64))).toBeNull();
    });

    it('lists the keys of one workspace only, newest first, including revoked ones', async () => {
      await store.createApiKey(apiKey('key_old', 'wsp_1', { createdAt: later(1) }));
      await store.createApiKey(apiKey('key_new', 'wsp_1', { createdAt: later(2) }));
      await store.createApiKey(
        apiKey('key_rev', 'wsp_1', { createdAt: later(3), revokedAt: later(4) }),
      );
      await store.createApiKey(apiKey('key_other', 'wsp_2'));
      const keys = await store.listApiKeys('wsp_1');
      expect(keys.map((k) => k.id)).toEqual(['key_rev', 'key_new', 'key_old']);
    });

    it('revokes a key of that workspace only, once', async () => {
      await store.createApiKey(apiKey('key_1', 'wsp_1'));
      expect(await store.revokeApiKey('wsp_2', 'key_1', later(5))).toBe(false);
      expect(await store.revokeApiKey('wsp_1', 'key_1', later(5))).toBe(true);
      expect(await store.revokeApiKey('wsp_1', 'key_1', later(6))).toBe(false);
      expect(await store.revokeApiKey('wsp_1', 'key_nope', later(5))).toBe(false);
      const revoked = await store.getApiKeyByTokenHash(apiKey('key_1', 'wsp_1').tokenHash);
      expect(revoked?.revokedAt).toEqual(later(5));
    });

    it('deletes keys with their workspace but keeps them when their creator leaves', async () => {
      await store.createApiKey(apiKey('key_1', 'wsp_1'));
      await store.createApiKey(apiKey('key_2', 'wsp_2'));
      await store.deleteUser('usr_a');
      expect(
        (await store.getApiKeyByTokenHash(apiKey('key_1', 'wsp_1').tokenHash))?.createdBy,
      ).toBeNull();
      await store.deleteWorkspace('wsp_1');
      expect(await store.getApiKeyByTokenHash(apiKey('key_1', 'wsp_1').tokenHash)).toBeNull();
      expect(await store.getApiKeyByTokenHash(apiKey('key_2', 'wsp_2').tokenHash)).not.toBeNull();
    });
  });

  describe('audit entries', () => {
    beforeEach(async () => {
      await store.createWorkspace(workspace('wsp_1'), 'usr_a');
      await store.createWorkspace(workspace('wsp_2'), 'usr_b');
    });

    it('round-trips entries exactly, newest first, per workspace', async () => {
      await store.createAuditEntries([
        auditEntry('aud_old', 'wsp_1', { createdAt: later(1) }),
        auditEntry('aud_new', 'wsp_1', { createdAt: later(2) }),
        auditEntry('aud_other', 'wsp_2'),
      ]);
      const entries = await store.listAuditEntries('wsp_1', { limit: 50, offset: 0 });
      expect(entries.map((e) => e.id)).toEqual(['aud_new', 'aud_old']);
      expect(entries[1]).toEqual(auditEntry('aud_old', 'wsp_1', { createdAt: later(1) }));
      expect(await store.listAuditEntries('wsp_none', { limit: 50, offset: 0 })).toEqual([]);
    });

    it('pages without repeating or skipping', async () => {
      const batch = [];
      for (let i = 0; i < 5; i++)
        batch.push(auditEntry(`aud_${i}`, 'wsp_1', { createdAt: later(i) }));
      await store.createAuditEntries(batch);
      const first = await store.listAuditEntries('wsp_1', { limit: 2, offset: 0 });
      const rest = await store.listAuditEntries('wsp_1', { limit: 10, offset: 2 });
      expect(first.map((e) => e.id)).toEqual(['aud_4', 'aud_3']);
      expect(rest.map((e) => e.id)).toEqual(['aud_2', 'aud_1', 'aud_0']);
    });

    it('purges entries before a cutoff, of one workspace only', async () => {
      await store.createAuditEntries([
        auditEntry('aud_old', 'wsp_1', { createdAt: later(1) }),
        auditEntry('aud_new', 'wsp_1', { createdAt: later(100) }),
        auditEntry('aud_other', 'wsp_2', { createdAt: later(1) }),
      ]);
      expect(await store.deleteAuditEntriesBefore('wsp_1', later(50))).toBe(1);
      expect(
        (await store.listAuditEntries('wsp_1', { limit: 50, offset: 0 })).map((e) => e.id),
      ).toEqual(['aud_new']);
      expect(
        (await store.listAuditEntries('wsp_2', { limit: 50, offset: 0 })).map((e) => e.id),
      ).toEqual(['aud_other']);
    });

    it('goes with the workspace when it is deleted', async () => {
      await store.createAuditEntries([auditEntry('aud_1', 'wsp_1')]);
      await store.deleteWorkspace('wsp_1');
      expect(await store.listAuditEntries('wsp_1', { limit: 50, offset: 0 })).toEqual([]);
    });
  });

  describe('retention policies', () => {
    it('starts with none, sets, changes and clears, and lists only workspaces that have one', async () => {
      await store.createWorkspace(workspace('wsp_1'), 'usr_a');
      await store.createWorkspace(workspace('wsp_2'), 'usr_b');
      expect((await store.getWorkspace('wsp_1'))?.retentionSeconds).toBeNull();
      expect(await store.listRetentionPolicies()).toEqual([]);

      await store.setWorkspaceRetention('wsp_1', 86_400);
      expect((await store.getWorkspace('wsp_1'))?.retentionSeconds).toBe(86_400);
      expect(await store.listRetentionPolicies()).toEqual([
        { workspaceId: 'wsp_1', retentionSeconds: 86_400 },
      ]);

      await store.setWorkspaceRetention('wsp_1', 3600);
      expect(await store.listRetentionPolicies()).toEqual([
        { workspaceId: 'wsp_1', retentionSeconds: 3600 },
      ]);
      await store.setWorkspaceRetention('wsp_1', null);
      expect(await store.listRetentionPolicies()).toEqual([]);
    });
  });
});
