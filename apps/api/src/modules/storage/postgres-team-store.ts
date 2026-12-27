import type { WorkspaceRole } from '@requestbin/shared';
import { and, asc, count, desc, eq, gt, isNull, lt, lte, sql } from 'drizzle-orm';
import {
  apiKeys,
  auditEntries,
  invites,
  memberships,
  sessions,
  users,
  workspaces,
} from '../../db/schema';
import type { Database } from './postgres-store';
import {
  EmailTakenError,
  type ApiKeyRecord,
  type AuditEntryRecord,
  type InviteAcceptance,
  type InviteRecord,
  type MemberChange,
  type MemberRecord,
  type SessionRecord,
  type TeamStore,
  type UserRecord,
  type WorkspaceRecord,
} from './team-types';

const UNIQUE_VIOLATION = '23505';

function isUniqueViolation(err: unknown): boolean {
  for (let current = err, depth = 0; current && depth < 5; depth++) {
    if ((current as { code?: unknown }).code === UNIQUE_VIOLATION) return true;
    current = (current as { cause?: unknown }).cause;
  }
  return false;
}

/** Thrown inside a transaction to undo it and report an outcome that is not an error. */
class Rollback<T> extends Error {
  constructor(readonly outcome: T) {
    super('rollback');
  }
}

type Tx = Parameters<Parameters<Database['transaction']>[0]>[0];

export class PostgresTeamStore implements TeamStore {
  constructor(private readonly db: Database) {}

  private async inTransaction<T>(work: (tx: Tx) => Promise<T>): Promise<T> {
    try {
      return await this.db.transaction(work);
    } catch (err) {
      if (err instanceof Rollback) return err.outcome as T;
      throw err;
    }
  }

  /** Changes to one workspace's membership queue here, so its owner count cannot be raced to zero. */
  private lockWorkspace(tx: Tx, workspaceId: string) {
    return tx.execute(
      sql`SELECT pg_advisory_xact_lock(hashtextextended(${'ws:' + workspaceId}, 0))`,
    );
  }

  async createUser(user: UserRecord) {
    try {
      await this.db.insert(users).values(user);
    } catch (err) {
      if (isUniqueViolation(err)) throw new EmailTakenError();
      throw err;
    }
  }

  async createFirstUser(user: UserRecord, workspace: WorkspaceRecord) {
    return this.db.transaction(async (tx) => {
      // Sign-ups queue here, so two of them cannot both find the table empty.
      await tx.execute(
        sql`SELECT pg_advisory_xact_lock(hashtextextended('requestbin:first-user', 0))`,
      );
      const [row] = await tx.select({ n: count() }).from(users);
      if ((row?.n ?? 0) > 0) return false;
      await tx.insert(users).values(user);
      await tx.insert(workspaces).values(workspace);
      await tx.insert(memberships).values({
        workspaceId: workspace.id,
        userId: user.id,
        role: 'owner',
        createdAt: workspace.createdAt,
      });
      return true;
    });
  }

  async getUserById(id: string) {
    const [row] = await this.db.select().from(users).where(eq(users.id, id)).limit(1);
    return row ?? null;
  }

  async getUserByEmail(email: string) {
    const [row] = await this.db
      .select()
      .from(users)
      .where(sql`lower(${users.email}) = ${email.toLowerCase()}`)
      .limit(1);
    return row ?? null;
  }

  async countUsers() {
    const [row] = await this.db.select({ n: count() }).from(users);
    return row?.n ?? 0;
  }

  async setPasswordHash(userId: string, passwordHash: string) {
    await this.db.update(users).set({ passwordHash }).where(eq(users.id, userId));
  }

  async deleteUser(userId: string) {
    await this.db.delete(users).where(eq(users.id, userId));
  }

  async createSession(session: SessionRecord) {
    await this.db.insert(sessions).values(session);
  }

  async getSessionByTokenHash(tokenHash: string) {
    const [row] = await this.db
      .select()
      .from(sessions)
      .where(eq(sessions.tokenHash, tokenHash))
      .limit(1);
    return row ?? null;
  }

  async touchSession(sessionId: string, at: Date) {
    await this.db.update(sessions).set({ lastUsedAt: at }).where(eq(sessions.id, sessionId));
  }

  async deleteSession(sessionId: string) {
    await this.db.delete(sessions).where(eq(sessions.id, sessionId));
  }

  async deleteUserSessions(userId: string) {
    await this.db.delete(sessions).where(eq(sessions.userId, userId));
  }

  async deleteExpiredSessions(cutoff: Date) {
    const removed = await this.db
      .delete(sessions)
      .where(lte(sessions.expiresAt, cutoff))
      .returning({ id: sessions.id });
    return removed.length;
  }

  async getWorkspace(id: string) {
    const [row] = await this.db.select().from(workspaces).where(eq(workspaces.id, id)).limit(1);
    return row ?? null;
  }

  async listWorkspacesForUser(userId: string) {
    const rows = await this.db
      .select({ workspace: workspaces, role: memberships.role })
      .from(memberships)
      .innerJoin(workspaces, eq(workspaces.id, memberships.workspaceId))
      .where(eq(memberships.userId, userId))
      .orderBy(asc(memberships.createdAt), asc(workspaces.id));
    return rows;
  }

  async createWorkspace(workspace: WorkspaceRecord, ownerId: string) {
    await this.db.transaction(async (tx) => {
      await tx.insert(workspaces).values(workspace);
      await tx.insert(memberships).values({
        workspaceId: workspace.id,
        userId: ownerId,
        role: 'owner',
        createdAt: workspace.createdAt,
      });
    });
  }

  async renameWorkspace(id: string, name: string) {
    await this.db.update(workspaces).set({ name }).where(eq(workspaces.id, id));
  }

  async deleteWorkspace(id: string) {
    await this.db.delete(workspaces).where(eq(workspaces.id, id));
  }

  async getRole(workspaceId: string, userId: string) {
    const [row] = await this.db
      .select({ role: memberships.role })
      .from(memberships)
      .where(and(eq(memberships.workspaceId, workspaceId), eq(memberships.userId, userId)))
      .limit(1);
    return row?.role ?? null;
  }

  async listMembers(workspaceId: string): Promise<MemberRecord[]> {
    return this.db
      .select({
        userId: users.id,
        email: users.email,
        name: users.name,
        role: memberships.role,
        joinedAt: memberships.createdAt,
      })
      .from(memberships)
      .innerJoin(users, eq(users.id, memberships.userId))
      .where(eq(memberships.workspaceId, workspaceId))
      .orderBy(asc(memberships.createdAt), asc(users.id));
  }

  private async currentRole(tx: Tx, workspaceId: string, userId: string) {
    const [row] = await tx
      .select({ role: memberships.role })
      .from(memberships)
      .where(and(eq(memberships.workspaceId, workspaceId), eq(memberships.userId, userId)))
      .limit(1);
    return row?.role ?? null;
  }

  private async ownerCount(tx: Tx, workspaceId: string) {
    const [row] = await tx
      .select({ n: count() })
      .from(memberships)
      .where(and(eq(memberships.workspaceId, workspaceId), eq(memberships.role, 'owner')));
    return row?.n ?? 0;
  }

  async setMemberRole(
    workspaceId: string,
    userId: string,
    role: WorkspaceRole,
  ): Promise<MemberChange> {
    return this.db.transaction(async (tx) => {
      await this.lockWorkspace(tx, workspaceId);
      const current = await this.currentRole(tx, workspaceId, userId);
      if (!current) return 'not-member';
      if (
        current === 'owner' &&
        role !== 'owner' &&
        (await this.ownerCount(tx, workspaceId)) <= 1
      ) {
        return 'last-owner';
      }
      await tx
        .update(memberships)
        .set({ role })
        .where(and(eq(memberships.workspaceId, workspaceId), eq(memberships.userId, userId)));
      return 'ok';
    });
  }

  async removeMember(workspaceId: string, userId: string): Promise<MemberChange> {
    return this.db.transaction(async (tx) => {
      await this.lockWorkspace(tx, workspaceId);
      const current = await this.currentRole(tx, workspaceId, userId);
      if (!current) return 'not-member';
      if (current === 'owner' && (await this.ownerCount(tx, workspaceId)) <= 1) return 'last-owner';
      await tx
        .delete(memberships)
        .where(and(eq(memberships.workspaceId, workspaceId), eq(memberships.userId, userId)));
      return 'ok';
    });
  }

  async createInvite(invite: InviteRecord) {
    await this.db.insert(invites).values(invite);
  }

  async getInviteByTokenHash(tokenHash: string) {
    const [row] = await this.db
      .select()
      .from(invites)
      .where(eq(invites.tokenHash, tokenHash))
      .limit(1);
    return row ?? null;
  }

  async listPendingInvites(workspaceId: string, now: Date) {
    return this.db
      .select()
      .from(invites)
      .where(
        and(
          eq(invites.workspaceId, workspaceId),
          isNull(invites.usedAt),
          isNull(invites.revokedAt),
          gt(invites.expiresAt, now),
        ),
      )
      .orderBy(desc(invites.createdAt), desc(invites.id));
  }

  async revokeInvite(workspaceId: string, inviteId: string, now: Date) {
    const rows = await this.db
      .update(invites)
      .set({ revokedAt: now })
      .where(
        and(
          eq(invites.id, inviteId),
          eq(invites.workspaceId, workspaceId),
          isNull(invites.usedAt),
          isNull(invites.revokedAt),
        ),
      )
      .returning({ id: invites.id });
    return rows.length > 0;
  }

  async createAuditEntries(entries: AuditEntryRecord[]) {
    if (entries.length > 0) await this.db.insert(auditEntries).values(entries);
  }

  async listAuditEntries(workspaceId: string, page: { limit: number; offset: number }) {
    return this.db
      .select()
      .from(auditEntries)
      .where(eq(auditEntries.workspaceId, workspaceId))
      .orderBy(desc(auditEntries.createdAt), desc(auditEntries.id))
      .limit(page.limit)
      .offset(page.offset);
  }

  async deleteAuditEntriesBefore(workspaceId: string, cutoff: Date) {
    const rows = await this.db
      .delete(auditEntries)
      .where(and(eq(auditEntries.workspaceId, workspaceId), lt(auditEntries.createdAt, cutoff)))
      .returning({ id: auditEntries.id });
    return rows.length;
  }

  async setWorkspaceRetention(id: string, retentionSeconds: number | null) {
    await this.db.update(workspaces).set({ retentionSeconds }).where(eq(workspaces.id, id));
  }

  async listRetentionPolicies() {
    const rows = await this.db
      .select({ workspaceId: workspaces.id, retentionSeconds: workspaces.retentionSeconds })
      .from(workspaces)
      .where(sql`${workspaces.retentionSeconds} is not null`);
    return rows.map((r) => ({ workspaceId: r.workspaceId, retentionSeconds: r.retentionSeconds! }));
  }

  async createApiKey(key: ApiKeyRecord) {
    await this.db.insert(apiKeys).values(key);
  }

  async getApiKeyByTokenHash(tokenHash: string) {
    const [row] = await this.db
      .select()
      .from(apiKeys)
      .where(eq(apiKeys.tokenHash, tokenHash))
      .limit(1);
    return row ?? null;
  }

  async listApiKeys(workspaceId: string) {
    return this.db
      .select()
      .from(apiKeys)
      .where(eq(apiKeys.workspaceId, workspaceId))
      .orderBy(desc(apiKeys.createdAt), desc(apiKeys.id));
  }

  async revokeApiKey(workspaceId: string, keyId: string, now: Date) {
    const rows = await this.db
      .update(apiKeys)
      .set({ revokedAt: now })
      .where(
        and(eq(apiKeys.id, keyId), eq(apiKeys.workspaceId, workspaceId), isNull(apiKeys.revokedAt)),
      )
      .returning({ id: apiKeys.id });
    return rows.length > 0;
  }

  async acceptInvite(
    inviteId: string,
    now: Date,
    who: { newUser: UserRecord } | { userId: string },
  ): Promise<InviteAcceptance> {
    const userId = 'newUser' in who ? who.newUser.id : who.userId;
    try {
      return await this.inTransaction(async (tx) => {
        // The row lock makes simultaneous accepts of one invite take turns; later ones find it used.
        const [claimed] = await tx
          .update(invites)
          .set({ usedAt: now, usedBy: null })
          .where(
            and(
              eq(invites.id, inviteId),
              isNull(invites.usedAt),
              isNull(invites.revokedAt),
              gt(invites.expiresAt, now),
            ),
          )
          .returning();
        if (!claimed) return 'unavailable' as const;

        if ('newUser' in who) {
          await tx.insert(users).values(who.newUser);
        } else if (await this.currentRole(tx, claimed.workspaceId, userId)) {
          throw new Rollback<InviteAcceptance>('already-member');
        }
        await tx.insert(memberships).values({
          workspaceId: claimed.workspaceId,
          userId,
          role: claimed.role,
          createdAt: now,
        });
        await tx.update(invites).set({ usedBy: userId }).where(eq(invites.id, inviteId));
        return 'ok' as const;
      });
    } catch (err) {
      if ('newUser' in who && isUniqueViolation(err)) throw new EmailTakenError();
      throw err;
    }
  }
}
