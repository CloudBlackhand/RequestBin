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

/** Accounts and everything that hangs off them. Grows with each part of the teams work. */
export interface TeamStore {
  /** Rejects with EmailTakenError when the e-mail is in use, in any letter case. */
  createUser(user: UserRecord): Promise<void>;
  /** Creates the user only when there are no users yet, atomically. Returns whether it did. */
  createFirstUser(user: UserRecord): Promise<boolean>;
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
}
