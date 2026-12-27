import { EmailTakenError, type SessionRecord, type TeamStore, type UserRecord } from './team-types';

export class InMemoryTeamStore implements TeamStore {
  private users = new Map<string, UserRecord>();
  private sessions = new Map<string, SessionRecord>();

  private byEmail(email: string) {
    const key = email.toLowerCase();
    return [...this.users.values()].find((u) => u.email.toLowerCase() === key) ?? null;
  }

  async createUser(user: UserRecord) {
    if (this.byEmail(user.email)) throw new EmailTakenError();
    this.users.set(user.id, { ...user });
  }

  async createFirstUser(user: UserRecord) {
    if (this.users.size > 0) return false;
    this.users.set(user.id, { ...user });
    return true;
  }

  async getUserById(id: string) {
    const user = this.users.get(id);
    return user ? { ...user } : null;
  }

  async getUserByEmail(email: string) {
    const user = this.byEmail(email);
    return user ? { ...user } : null;
  }

  async countUsers() {
    return this.users.size;
  }

  async setPasswordHash(userId: string, passwordHash: string) {
    const user = this.users.get(userId);
    if (user) user.passwordHash = passwordHash;
  }

  async deleteUser(userId: string) {
    this.users.delete(userId);
    await this.deleteUserSessions(userId);
  }

  async createSession(session: SessionRecord) {
    this.sessions.set(session.id, { ...session });
  }

  async getSessionByTokenHash(tokenHash: string) {
    const found = [...this.sessions.values()].find((s) => s.tokenHash === tokenHash);
    return found ? { ...found } : null;
  }

  async touchSession(sessionId: string, at: Date) {
    const session = this.sessions.get(sessionId);
    if (session) session.lastUsedAt = at;
  }

  async deleteSession(sessionId: string) {
    this.sessions.delete(sessionId);
  }

  async deleteUserSessions(userId: string) {
    for (const [id, s] of this.sessions) if (s.userId === userId) this.sessions.delete(id);
  }

  async deleteExpiredSessions(cutoff: Date) {
    let removed = 0;
    for (const [id, s] of this.sessions) {
      if (s.expiresAt <= cutoff) {
        this.sessions.delete(id);
        removed++;
      }
    }
    return removed;
  }
}
