import type { WorkspaceRole } from '@requestbin/shared';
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

interface Membership {
  role: WorkspaceRole;
  createdAt: Date;
}

export class InMemoryTeamStore implements TeamStore {
  private users = new Map<string, UserRecord>();
  private sessions = new Map<string, SessionRecord>();
  private workspaces = new Map<string, WorkspaceRecord>();
  private members = new Map<string, Map<string, Membership>>();
  private invites = new Map<string, InviteRecord>();
  private apiKeys = new Map<string, ApiKeyRecord>();
  private audit = new Map<string, AuditEntryRecord>();

  private byEmail(email: string) {
    const key = email.toLowerCase();
    return [...this.users.values()].find((u) => u.email.toLowerCase() === key) ?? null;
  }

  async createUser(user: UserRecord) {
    if (this.byEmail(user.email)) throw new EmailTakenError();
    this.users.set(user.id, { ...user });
  }

  async createFirstUser(user: UserRecord, workspace: WorkspaceRecord) {
    if (this.users.size > 0) return false;
    this.users.set(user.id, { ...user });
    await this.createWorkspace(workspace, user.id);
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
    for (const group of this.members.values()) group.delete(userId);
    for (const [id, invite] of this.invites)
      if (invite.createdBy === userId) this.invites.delete(id);
    for (const key of this.apiKeys.values()) if (key.createdBy === userId) key.createdBy = null;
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

  async getWorkspace(id: string) {
    const ws = this.workspaces.get(id);
    return ws ? { ...ws } : null;
  }

  async listWorkspacesForUser(userId: string) {
    const out: { workspace: WorkspaceRecord; role: WorkspaceRole }[] = [];
    for (const [workspaceId, group] of this.members) {
      const membership = group.get(userId);
      const workspace = this.workspaces.get(workspaceId);
      if (membership && workspace) out.push({ workspace: { ...workspace }, role: membership.role });
    }
    return out;
  }

  async createWorkspace(workspace: WorkspaceRecord, ownerId: string) {
    this.workspaces.set(workspace.id, { ...workspace });
    this.members.set(
      workspace.id,
      new Map([[ownerId, { role: 'owner', createdAt: workspace.createdAt }]]),
    );
  }

  async renameWorkspace(id: string, name: string) {
    const ws = this.workspaces.get(id);
    if (ws) ws.name = name;
  }

  async deleteWorkspace(id: string) {
    this.workspaces.delete(id);
    this.members.delete(id);
    for (const [inviteId, invite] of this.invites) {
      if (invite.workspaceId === id) this.invites.delete(inviteId);
    }
    for (const [keyId, key] of this.apiKeys) {
      if (key.workspaceId === id) this.apiKeys.delete(keyId);
    }
    for (const [entryId, entry] of this.audit) {
      if (entry.workspaceId === id) this.audit.delete(entryId);
    }
  }

  async getRole(workspaceId: string, userId: string) {
    return this.members.get(workspaceId)?.get(userId)?.role ?? null;
  }

  async listMembers(workspaceId: string): Promise<MemberRecord[]> {
    const group = this.members.get(workspaceId);
    if (!group) return [];
    const out: MemberRecord[] = [];
    for (const [userId, m] of group) {
      const user = this.users.get(userId);
      if (user) {
        out.push({
          userId,
          email: user.email,
          name: user.name,
          role: m.role,
          joinedAt: m.createdAt,
        });
      }
    }
    return out.sort(
      (a, b) => a.joinedAt.getTime() - b.joinedAt.getTime() || a.userId.localeCompare(b.userId),
    );
  }

  private owners(group: Map<string, Membership>) {
    return [...group.values()].filter((m) => m.role === 'owner').length;
  }

  async setMemberRole(
    workspaceId: string,
    userId: string,
    role: WorkspaceRole,
  ): Promise<MemberChange> {
    const group = this.members.get(workspaceId);
    const membership = group?.get(userId);
    if (!group || !membership) return 'not-member';
    if (membership.role === 'owner' && role !== 'owner' && this.owners(group) <= 1) {
      return 'last-owner';
    }
    membership.role = role;
    return 'ok';
  }

  async removeMember(workspaceId: string, userId: string): Promise<MemberChange> {
    const group = this.members.get(workspaceId);
    const membership = group?.get(userId);
    if (!group || !membership) return 'not-member';
    if (membership.role === 'owner' && this.owners(group) <= 1) return 'last-owner';
    group.delete(userId);
    return 'ok';
  }

  async createInvite(invite: InviteRecord) {
    this.invites.set(invite.id, { ...invite });
  }

  async getInviteByTokenHash(tokenHash: string) {
    const found = [...this.invites.values()].find((i) => i.tokenHash === tokenHash);
    return found ? { ...found } : null;
  }

  async listPendingInvites(workspaceId: string, now: Date) {
    return [...this.invites.values()]
      .filter(
        (i) => i.workspaceId === workspaceId && !i.usedAt && !i.revokedAt && i.expiresAt > now,
      )
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
      .map((i) => ({ ...i }));
  }

  async revokeInvite(workspaceId: string, inviteId: string, now: Date) {
    const invite = this.invites.get(inviteId);
    if (!invite || invite.workspaceId !== workspaceId || invite.revokedAt || invite.usedAt) {
      return false;
    }
    invite.revokedAt = now;
    return true;
  }

  async createAuditEntries(entries: AuditEntryRecord[]) {
    for (const entry of entries) this.audit.set(entry.id, { ...entry });
  }

  async listAuditEntries(workspaceId: string, page: { limit: number; offset: number }) {
    return [...this.audit.values()]
      .filter((e) => e.workspaceId === workspaceId)
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime() || (a.id < b.id ? 1 : -1))
      .slice(page.offset, page.offset + page.limit)
      .map((e) => ({ ...e }));
  }

  async deleteAuditEntriesBefore(workspaceId: string, cutoff: Date) {
    let removed = 0;
    for (const [id, entry] of this.audit) {
      if (entry.workspaceId === workspaceId && entry.createdAt < cutoff) {
        this.audit.delete(id);
        removed++;
      }
    }
    return removed;
  }

  async setWorkspaceRetention(id: string, retentionSeconds: number | null) {
    const ws = this.workspaces.get(id);
    if (ws) ws.retentionSeconds = retentionSeconds;
  }

  async listRetentionPolicies() {
    return [...this.workspaces.values()]
      .filter(
        (w): w is WorkspaceRecord & { retentionSeconds: number } => w.retentionSeconds !== null,
      )
      .map((w) => ({ workspaceId: w.id, retentionSeconds: w.retentionSeconds }));
  }

  async createApiKey(key: ApiKeyRecord) {
    this.apiKeys.set(key.id, { ...key });
  }

  async getApiKeyByTokenHash(tokenHash: string) {
    const found = [...this.apiKeys.values()].find((k) => k.tokenHash === tokenHash);
    return found ? { ...found } : null;
  }

  async listApiKeys(workspaceId: string) {
    return [...this.apiKeys.values()]
      .filter((k) => k.workspaceId === workspaceId)
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
      .map((k) => ({ ...k }));
  }

  async revokeApiKey(workspaceId: string, keyId: string, now: Date) {
    const key = this.apiKeys.get(keyId);
    if (!key || key.workspaceId !== workspaceId || key.revokedAt) return false;
    key.revokedAt = now;
    return true;
  }

  async acceptInvite(
    inviteId: string,
    now: Date,
    who: { newUser: UserRecord } | { userId: string },
  ): Promise<InviteAcceptance> {
    const invite = this.invites.get(inviteId);
    if (!invite || invite.usedAt || invite.revokedAt || invite.expiresAt <= now)
      return 'unavailable';
    const group = this.members.get(invite.workspaceId);
    if (!group) return 'unavailable';

    if ('newUser' in who) {
      if (this.byEmail(who.newUser.email)) throw new EmailTakenError();
      this.users.set(who.newUser.id, { ...who.newUser });
    } else if (group.has(who.userId)) {
      return 'already-member';
    }
    const userId = 'newUser' in who ? who.newUser.id : who.userId;
    group.set(userId, { role: invite.role, createdAt: now });
    invite.usedAt = now;
    invite.usedBy = userId;
    return 'ok';
  }
}
