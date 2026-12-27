import { beforeEach, describe, expect, it } from 'vitest';
import {
  EmailTakenError,
  type WorkspaceRecord,
  type SessionRecord,
  type TeamStore,
  type UserRecord,
} from '../../src/modules/storage/team-types';
import { availableStoreKinds, createTeamStore } from './stores';

const T0 = new Date('2026-12-24T18:00:00.000Z');
const later = (seconds: number) => new Date(T0.getTime() + seconds * 1000);

const user = (id: string, email: string, over: Partial<UserRecord> = {}): UserRecord => ({
  id,
  email,
  name: `User ${id}`,
  passwordHash: 'scrypt$15$8$1$salt$hash',
  createdAt: T0,
  ...over,
});

const ws = (id: string): WorkspaceRecord => ({
  id,
  name: `Workspace ${id}`,
  retentionSeconds: null,
  createdAt: T0,
});

const session = (id: string, userId: string, over: Partial<SessionRecord> = {}): SessionRecord => ({
  id,
  tokenHash: `hash_${id}`.padEnd(64, '0'),
  userId,
  createdAt: T0,
  expiresAt: later(3600),
  lastUsedAt: T0,
  userAgent: 'vitest',
  ...over,
});

describe.each(availableStoreKinds())('TeamStore contract: users and sessions (%s)', (kind) => {
  let store: TeamStore;
  beforeEach(async () => {
    store = await createTeamStore(kind);
  });

  describe('users', () => {
    it('round-trips a user by id and by e-mail', async () => {
      await store.createUser(user('usr_1', 'ana@example.com'));
      expect(await store.getUserById('usr_1')).toEqual(user('usr_1', 'ana@example.com'));
      expect(await store.getUserByEmail('ana@example.com')).toMatchObject({ id: 'usr_1' });
    });

    it('finds a user whatever the case of the e-mail', async () => {
      await store.createUser(user('usr_1', 'ana@example.com'));
      expect(await store.getUserByEmail('ANA@Example.COM')).toMatchObject({ id: 'usr_1' });
    });

    it('returns null for an unknown user', async () => {
      expect(await store.getUserById('usr_nope')).toBeNull();
      expect(await store.getUserByEmail('nobody@example.com')).toBeNull();
    });

    it('refuses a second account with the same e-mail, in any case', async () => {
      await store.createUser(user('usr_1', 'ana@example.com'));
      await expect(store.createUser(user('usr_2', 'ana@example.com'))).rejects.toBeInstanceOf(
        EmailTakenError,
      );
      await expect(store.createUser(user('usr_3', 'ANA@EXAMPLE.COM'))).rejects.toBeInstanceOf(
        EmailTakenError,
      );
      expect(await store.countUsers()).toBe(1);
    });

    it('counts users', async () => {
      expect(await store.countUsers()).toBe(0);
      await store.createUser(user('usr_1', 'a@example.com'));
      await store.createUser(user('usr_2', 'b@example.com'));
      expect(await store.countUsers()).toBe(2);
    });

    it('lets exactly one of several concurrent sign-ups with one e-mail win', async () => {
      const results = await Promise.allSettled(
        Array.from({ length: 6 }, (_, i) => store.createUser(user(`usr_${i}`, 'race@example.com'))),
      );
      expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
      for (const r of results.filter((x) => x.status === 'rejected')) {
        expect((r as PromiseRejectedResult).reason).toBeInstanceOf(EmailTakenError);
      }
      expect(await store.countUsers()).toBe(1);
    });

    it('creates the first user only on an empty install', async () => {
      expect(await store.createFirstUser(user('usr_1', 'first@example.com'), ws('wsp_1'))).toBe(
        true,
      );
      expect(await store.createFirstUser(user('usr_2', 'second@example.com'), ws('wsp_2'))).toBe(
        false,
      );
      expect(await store.countUsers()).toBe(1);
      expect(await store.getUserByEmail('second@example.com')).toBeNull();
    });

    it('lets exactly one of several concurrent first sign-ups become the first user', async () => {
      const results = await Promise.all(
        Array.from({ length: 8 }, (_, i) =>
          store.createFirstUser(user(`usr_${i}`, `first${i}@example.com`), ws(`wsp_${i}`)),
        ),
      );
      expect(results.filter(Boolean)).toHaveLength(1);
      expect(await store.countUsers()).toBe(1);
    });

    it('updates a password hash', async () => {
      await store.createUser(user('usr_1', 'ana@example.com'));
      await store.setPasswordHash('usr_1', 'scrypt$15$8$1$new$hash');
      expect((await store.getUserById('usr_1'))?.passwordHash).toBe('scrypt$15$8$1$new$hash');
    });
  });

  describe('sessions', () => {
    beforeEach(async () => {
      await store.createUser(user('usr_1', 'ana@example.com'));
      await store.createUser(user('usr_2', 'bo@example.com'));
    });

    it('round-trips a session by its token hash', async () => {
      const s = session('ses_1', 'usr_1');
      await store.createSession(s);
      expect(await store.getSessionByTokenHash(s.tokenHash)).toEqual(s);
      expect(await store.getSessionByTokenHash('f'.repeat(64))).toBeNull();
    });

    it('records when a session was last used', async () => {
      const s = session('ses_1', 'usr_1');
      await store.createSession(s);
      await store.touchSession('ses_1', later(60));
      expect((await store.getSessionByTokenHash(s.tokenHash))?.lastUsedAt).toEqual(later(60));
    });

    it('deletes one session, and all sessions of one user', async () => {
      const a = session('ses_a', 'usr_1');
      const b = session('ses_b', 'usr_1');
      const c = session('ses_c', 'usr_2');
      for (const s of [a, b, c]) await store.createSession(s);

      await store.deleteSession('ses_a');
      expect(await store.getSessionByTokenHash(a.tokenHash)).toBeNull();
      expect(await store.getSessionByTokenHash(b.tokenHash)).not.toBeNull();

      await store.deleteUserSessions('usr_1');
      expect(await store.getSessionByTokenHash(b.tokenHash)).toBeNull();
      expect(await store.getSessionByTokenHash(c.tokenHash)).not.toBeNull();
    });

    it('purges expired sessions only', async () => {
      const old = session('ses_old', 'usr_1', { expiresAt: later(10) });
      const live = session('ses_live', 'usr_1', { expiresAt: later(10_000) });
      await store.createSession(old);
      await store.createSession(live);
      expect(await store.deleteExpiredSessions(later(60))).toBe(1);
      expect(await store.getSessionByTokenHash(old.tokenHash)).toBeNull();
      expect(await store.getSessionByTokenHash(live.tokenHash)).not.toBeNull();
    });

    it('removes sessions together with their user', async () => {
      const s = session('ses_1', 'usr_1');
      await store.createSession(s);
      await store.deleteUser('usr_1');
      expect(await store.getUserById('usr_1')).toBeNull();
      expect(await store.getSessionByTokenHash(s.tokenHash)).toBeNull();
    });
  });
});
