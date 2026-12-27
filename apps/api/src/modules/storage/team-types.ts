import type { AuditAction, WorkspaceRole } from '@requestbin/shared';

export class EmailTakenError extends Error {
  constructor() {
    super('An account with this e-mail already exists.');
  }
}

export interface UserRecord {
  id: string;
  /** Stored as given by the service, which lower-cases it. Lookups ignore case regardless. */
  email: string;
  name: string;
  passwordHash: string;
  createdAt: Date;
}

export interface SessionRecord {
  id: string;
  /** SHA-256 of the session token. The token itself is never stored. */
  tokenHash: string;
  userId: string;
  createdAt: Date;
  expiresAt: Date;
  lastUsedAt: Date;
  userAgent: string | null;
}

export interface ApiKeyRecord {
  id: string;
  workspaceId: string;
  name: string;
  /** Never more than member: a leaked key must not manage people or mint more keys. */
  role: 'viewer' | 'member';
  /** SHA-256 of the key. The key itself is shown once, at creation, and never stored. */
  tokenHash: string;
  /** Who created it. Null when that account was removed; the key itself lives on. */
  createdBy: string | null;
  createdAt: Date;
  /** Null means it does not expire on its own. */
  expiresAt: Date | null;
  revokedAt: Date | null;
}

/** Accounts and everything that hangs off them. Grows with each part of the teams work. */
export interface TeamStore extends WorkspaceStore {
  /** Rejects with EmailTakenError when the e-mail is in use, in any letter case. */
  createUser(user: UserRecord): Promise<void>;
  /**
   * Creates the user, their workspace and the owner membership, only when there are no users yet,
   * atomically. Returns whether it did.
   */
  createFirstUser(user: UserRecord, workspace: WorkspaceRecord): Promise<boolean>;
  getUserById(id: string): Promise<UserRecord | null>;
  getUserByEmail(email: string): Promise<UserRecord | null>;
  countUsers(): Promise<number>;
  setPasswordHash(userId: string, passwordHash: string): Promise<void>;
  /** Removes the user and, with it, their sessions. */
  deleteUser(userId: string): Promise<void>;

  createSession(session: SessionRecord): Promise<void>;
  getSessionByTokenHash(tokenHash: string): Promise<SessionRecord | null>;
  touchSession(sessionId: string, at: Date): Promise<void>;
  deleteSession(sessionId: string): Promise<void>;
  deleteUserSessions(userId: string): Promise<void>;
  /** Removes sessions that expired at or before the cutoff and returns how many went. */
  deleteExpiredSessions(cutoff: Date): Promise<number>;

  createApiKey(key: ApiKeyRecord): Promise<void>;
  getApiKeyByTokenHash(tokenHash: string): Promise<ApiKeyRecord | null>;
  /** Every key of the workspace, newest first, revoked ones included: admins see what existed. */
  listApiKeys(workspaceId: string): Promise<ApiKeyRecord[]>;
  /** Revokes a key of that workspace. False when it does not exist there or is already revoked. */
  revokeApiKey(workspaceId: string, keyId: string, now: Date): Promise<boolean>;

  /** Several at once: a sign-in lands in every workspace the person belongs to. */
  createAuditEntries(entries: AuditEntryRecord[]): Promise<void>;
  /** Newest first. */
  listAuditEntries(
    workspaceId: string,
    page: { limit: number; offset: number },
  ): Promise<AuditEntryRecord[]>;
  /** Retention enforcement: removes entries older than the cutoff, returns how many. */
  deleteAuditEntriesBefore(workspaceId: string, cutoff: Date): Promise<number>;

  setWorkspaceRetention(id: string, retentionSeconds: number | null): Promise<void>;
  /** Every workspace that limits how long it keeps things, for the retention job. */
  listRetentionPolicies(): Promise<{ workspaceId: string; retentionSeconds: number }[]>;
}

export interface WorkspaceRecord {
  id: string;
  name: string;
  /** Hard cap on how long the workspace's bins and audit entries are kept. Null: no extra limit. */
  retentionSeconds: number | null;
  createdAt: Date;
}

export interface AuditEntryRecord {
  id: string;
  workspaceId: string;
  actorType: 'user' | 'key';
  actorId: string;
  /** E-mail or key name, frozen at the time: the record must survive the actor leaving. */
  actorLabel: string;
  action: AuditAction;
  targetType: 'workspace' | 'user' | 'invite' | 'key' | 'bin' | null;
  targetId: string | null;
  targetLabel: string | null;
  /** Small extras like the old and new role. Never a secret, never a request body. */
  details: Record<string, unknown> | null;
  createdAt: Date;
}

export interface MemberRecord {
  userId: string;
  email: string;
  name: string;
  role: WorkspaceRole;
  joinedAt: Date;
}

export interface InviteRecord {
  id: string;
  workspaceId: string;
  /** SHA-256 of the invite token. The token is shown once, to the person who creates the invite. */
  tokenHash: string;
  role: WorkspaceRole;
  /** When set, only an account with this e-mail may use the invite. */
  email: string | null;
  createdBy: string;
  createdAt: Date;
  expiresAt: Date;
  usedAt: Date | null;
  usedBy: string | null;
  revokedAt: Date | null;
}

export type MemberChange = 'ok' | 'not-member' | 'last-owner';
export type InviteAcceptance = 'ok' | 'unavailable' | 'already-member';

/** Workspaces, who belongs to them, and the invitations that add people. */
export interface WorkspaceStore {
  getWorkspace(id: string): Promise<WorkspaceRecord | null>;
  listWorkspacesForUser(
    userId: string,
  ): Promise<{ workspace: WorkspaceRecord; role: WorkspaceRole }[]>;
  /** Creates the workspace with `ownerId` as its owner, in one step. */
  createWorkspace(workspace: WorkspaceRecord, ownerId: string): Promise<void>;
  renameWorkspace(id: string, name: string): Promise<void>;
  deleteWorkspace(id: string): Promise<void>;

  getRole(workspaceId: string, userId: string): Promise<WorkspaceRole | null>;
  listMembers(workspaceId: string): Promise<MemberRecord[]>;
  /** Never leaves a workspace without an owner, even when two changes race. */
  setMemberRole(workspaceId: string, userId: string, role: WorkspaceRole): Promise<MemberChange>;
  removeMember(workspaceId: string, userId: string): Promise<MemberChange>;

  createInvite(invite: InviteRecord): Promise<void>;
  getInviteByTokenHash(tokenHash: string): Promise<InviteRecord | null>;
  /** Invites that are neither used, revoked nor expired at `now`, newest first. */
  listPendingInvites(workspaceId: string, now: Date): Promise<InviteRecord[]>;
  revokeInvite(workspaceId: string, inviteId: string, now: Date): Promise<boolean>;
  /**
   * Uses an invite once and adds the person to the workspace, together. With `newUser` it also
   * creates the account, and rejects with EmailTakenError when the e-mail is in use.
   */
  acceptInvite(
    inviteId: string,
    now: Date,
    who: { newUser: UserRecord } | { userId: string },
  ): Promise<InviteAcceptance>;
}
