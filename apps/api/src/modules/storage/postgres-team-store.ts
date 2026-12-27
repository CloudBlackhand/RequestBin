import { eq, lte, sql } from 'drizzle-orm';
import { sessions, users } from '../../db/schema';
import type { Database } from './postgres-store';
import { EmailTakenError, type SessionRecord, type TeamStore, type UserRecord } from './team-types';

const UNIQUE_VIOLATION = '23505';

function isUniqueViolation(err: unknown): boolean {
  for (let current = err, depth = 0; current && depth < 5; depth++) {
    if ((current as { code?: unknown }).code === UNIQUE_VIOLATION) return true;
    current = (current as { cause?: unknown }).cause;
  }
  return false;
}

export class PostgresTeamStore implements TeamStore {
  constructor(private readonly db: Database) {}

  async createUser(user: UserRecord) {
    try {
      await this.db.insert(users).values(user);
    } catch (err) {
      if (isUniqueViolation(err)) throw new EmailTakenError();
      throw err;
    }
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
    const [row] = await this.db.select({ n: sql<number>`count(*)::int` }).from(users);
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
}
