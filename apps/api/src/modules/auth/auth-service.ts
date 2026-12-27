import type { Config } from '../../config';
import { errors } from '../../lib/errors';
import { hashPassword, needsRehash, verifyPassword } from '../../lib/password';
import {
  generateAuditEntryId,
  generateSessionId,
  generateSessionToken,
  generateUserId,
  generateWorkspaceId,
  hashToken,
  parseBearerToken,
} from '../../lib/security';
import type { Clock } from '../bins/bin-service';
import {
  EmailTakenError,
  type SessionRecord,
  type TeamStore,
  type UserRecord,
} from '../storage/team-types';
import { findUsableInvite } from '../workspaces/workspace-service';

/** Writing a session's last-used time on every call would turn each read into a write. */
const TOUCH_AFTER_MS = 60_000;

export interface PublicUser {
  id: string;
  email: string;
  name: string;
  createdAt: string;
}

export interface Authenticated {
  user: UserRecord;
  session: SessionRecord;
}

export interface SignedIn {
  token: string;
  expiresAt: string;
  user: PublicUser;
}

export const toPublicUser = (u: UserRecord): PublicUser => ({
  id: u.id,
  email: u.email,
  name: u.name,
  createdAt: u.createdAt.toISOString(),
});

export const normalizeEmail = (email: string): string => email.trim().toLowerCase();

export class AuthService {
  private dummyHash: Promise<string> | undefined;

  constructor(
    private readonly team: TeamStore,
    private readonly config: Config,
    private readonly clock: Clock,
  ) {}

  async registrationOpen(): Promise<boolean> {
    return (await this.team.countUsers()) === 0;
  }

  /** Only the first account on an empty install can sign itself up. Everyone else arrives by invitation. */
  async registerFirstUser(
    input: { email: string; name: string; password: string },
    userAgent: string | null,
  ): Promise<SignedIn> {
    // Checked before hashing, so a closed door cannot be used to make the server do scrypt work.
    if (!(await this.registrationOpen())) throw errors.registrationClosed();
    const user: UserRecord = {
      id: generateUserId(),
      email: normalizeEmail(input.email),
      name: input.name.trim(),
      passwordHash: await hashPassword(input.password, this.config.PASSWORD_SCRYPT_LOG_N),
      createdAt: this.clock(),
    };
    const workspace = {
      id: generateWorkspaceId(),
      name: `${user.name}'s workspace`.slice(0, 80),
      retentionSeconds: null,
      createdAt: user.createdAt,
    };
    if (!(await this.team.createFirstUser(user, workspace))) throw errors.registrationClosed();
    return this.startSession(user, userAgent);
  }

  /** Creates an account from an invitation. The invitation decides which workspace and role. */
  async registerWithInvite(
    input: { email: string; name: string; password: string; inviteToken: string },
    userAgent: string | null,
  ): Promise<SignedIn> {
    const now = this.clock();
    const email = normalizeEmail(input.email);
    // Checked before hashing, so a bad token cannot be used to make the server do scrypt work.
    const invite = await findUsableInvite(this.team, input.inviteToken, now);
    if (!invite || (invite.email && invite.email !== email)) throw errors.inviteInvalid();
    const user: UserRecord = {
      id: generateUserId(),
      email,
      name: input.name.trim(),
      passwordHash: await hashPassword(input.password, this.config.PASSWORD_SCRYPT_LOG_N),
      createdAt: now,
    };
    let result;
    try {
      result = await this.team.acceptInvite(invite.id, now, { newUser: user });
    } catch (err) {
      if (err instanceof EmailTakenError) throw errors.emailTaken();
      throw err;
    }
    if (result !== 'ok') throw errors.inviteInvalid();
    // Joining is a workspace event, whichever door the person came in through.
    await this.team.createAuditEntries([
      {
        id: generateAuditEntryId(),
        workspaceId: invite.workspaceId,
        actorType: 'user',
        actorId: user.id,
        actorLabel: user.email,
        action: 'invite-accepted',
        targetType: 'invite',
        targetId: invite.id,
        targetLabel: null,
        details: { role: invite.role },
        createdAt: now,
      },
    ]);
    return this.startSession(user, userAgent);
  }

  async login(email: string, password: string, userAgent: string | null): Promise<SignedIn> {
    const user = await this.team.getUserByEmail(normalizeEmail(email));
    // An unknown account still pays for a hash check, so timing does not tell accounts apart.
    const valid = await verifyPassword(password, user?.passwordHash ?? (await this.dummy()));
    if (!user || !valid) throw errors.invalidCredentials();
    if (needsRehash(user.passwordHash, this.config.PASSWORD_SCRYPT_LOG_N)) {
      await this.team.setPasswordHash(
        user.id,
        await hashPassword(password, this.config.PASSWORD_SCRYPT_LOG_N),
      );
    }
    // One entry per workspace the person belongs to, so each team sees its own sign-ins.
    const mine = await this.team.listWorkspacesForUser(user.id);
    await this.team.createAuditEntries(
      mine.map((m) => ({
        id: generateAuditEntryId(),
        workspaceId: m.workspace.id,
        actorType: 'user' as const,
        actorId: user.id,
        actorLabel: user.email,
        action: 'sign-in' as const,
        targetType: null,
        targetId: null,
        targetLabel: null,
        details: null,
        createdAt: this.clock(),
      })),
    );
    return this.startSession(user, userAgent);
  }

  /** Resolves `Authorization: Bearer rbs_...` to a live session, or null. */
  async authenticate(header: string | undefined): Promise<Authenticated | null> {
    const token = parseBearerToken(header);
    if (!token?.startsWith('rbs_')) return null;
    const session = await this.team.getSessionByTokenHash(hashToken(token));
    const now = this.clock();
    if (!session || session.expiresAt <= now) return null;
    const user = await this.team.getUserById(session.userId);
    if (!user) return null;
    if (now.getTime() - session.lastUsedAt.getTime() > TOUCH_AFTER_MS) {
      await this.team.touchSession(session.id, now);
    }
    return { user, session };
  }

  async requireSession(header: string | undefined): Promise<Authenticated> {
    const auth = await this.authenticate(header);
    if (!auth) throw errors.signInRequired();
    return auth;
  }

  async logout(session: SessionRecord) {
    await this.team.deleteSession(session.id);
  }

  /** Sets a new password, keeps the session that asked and ends every other one. */
  async changePassword(auth: Authenticated, current: string, next: string) {
    if (!(await verifyPassword(current, auth.user.passwordHash))) throw errors.invalidCredentials();
    await this.team.setPasswordHash(
      auth.user.id,
      await hashPassword(next, this.config.PASSWORD_SCRYPT_LOG_N),
    );
    await this.team.deleteUserSessions(auth.user.id);
    await this.team.createSession({ ...auth.session, lastUsedAt: this.clock() });
  }

  private dummy(): Promise<string> {
    this.dummyHash ??= hashPassword('requestbin-dummy-password', this.config.PASSWORD_SCRYPT_LOG_N);
    return this.dummyHash;
  }

  private async startSession(user: UserRecord, userAgent: string | null): Promise<SignedIn> {
    const token = generateSessionToken();
    const now = this.clock();
    const session: SessionRecord = {
      id: generateSessionId(),
      tokenHash: hashToken(token),
      userId: user.id,
      createdAt: now,
      expiresAt: new Date(now.getTime() + this.config.SESSION_TTL_SECONDS * 1000),
      lastUsedAt: now,
      userAgent: userAgent?.slice(0, 256) ?? null,
    };
    await this.team.createSession(session);
    return { token, expiresAt: session.expiresAt.toISOString(), user: toPublicUser(user) };
  }
}
