import { roleAtLeast, type WorkspaceRole } from '@requestbin/shared';
import type { Config } from '../../config';
import { errors } from '../../lib/errors';
import {
  generateApiKeyId,
  generateApiKeyToken,
  generateInviteId,
  generateInviteToken,
  generateWorkspaceId,
  hashToken,
} from '../../lib/security';
import type { Clock } from '../bins/bin-service';
import type {
  ApiKeyRecord,
  InviteRecord,
  MemberRecord,
  TeamStore,
  UserRecord,
  WorkspaceRecord,
} from '../storage/team-types';

const DEFAULT_INVITE_TTL_SECONDS = 7 * 86_400;
export const MAX_INVITE_TTL_SECONDS = 30 * 86_400;
export const MAX_API_KEY_TTL_SECONDS = 365 * 86_400;

export interface WorkspaceView {
  id: string;
  name: string;
  createdAt: string;
  role: WorkspaceRole;
}

export interface MemberView {
  userId: string;
  email: string;
  name: string;
  role: WorkspaceRole;
  joinedAt: string;
}

export interface ApiKeyView {
  id: string;
  name: string;
  role: 'viewer' | 'member';
  createdBy: string | null;
  createdAt: string;
  expiresAt: string | null;
  revokedAt: string | null;
}

export interface InviteView {
  id: string;
  role: WorkspaceRole;
  email: string | null;
  createdBy: string;
  createdAt: string;
  expiresAt: string;
}

const workspaceView = (w: WorkspaceRecord, role: WorkspaceRole): WorkspaceView => ({
  id: w.id,
  name: w.name,
  createdAt: w.createdAt.toISOString(),
  role,
});

const memberView = (m: MemberRecord): MemberView => ({
  userId: m.userId,
  email: m.email,
  name: m.name,
  role: m.role,
  joinedAt: m.joinedAt.toISOString(),
});

const apiKeyView = (k: ApiKeyRecord): ApiKeyView => ({
  id: k.id,
  name: k.name,
  role: k.role,
  createdBy: k.createdBy,
  createdAt: k.createdAt.toISOString(),
  expiresAt: k.expiresAt?.toISOString() ?? null,
  revokedAt: k.revokedAt?.toISOString() ?? null,
});

const inviteView = (i: InviteRecord): InviteView => ({
  id: i.id,
  role: i.role,
  email: i.email,
  createdBy: i.createdBy,
  createdAt: i.createdAt.toISOString(),
  expiresAt: i.expiresAt.toISOString(),
});

/** A key that can still authenticate, or null. Unknown, revoked and expired look the same. */
export async function findUsableApiKey(
  team: TeamStore,
  token: string,
  now: Date,
): Promise<ApiKeyRecord | null> {
  const key = await team.getApiKeyByTokenHash(hashToken(token));
  if (!key || key.revokedAt || (key.expiresAt !== null && key.expiresAt <= now)) return null;
  return key;
}

/** An invite that can still be used, or null. Unknown, used, revoked and expired look the same. */
export async function findUsableInvite(
  team: TeamStore,
  token: string,
  now: Date,
): Promise<InviteRecord | null> {
  const invite = await team.getInviteByTokenHash(hashToken(token));
  if (!invite || invite.usedAt || invite.revokedAt || invite.expiresAt <= now) return null;
  return invite;
}

export class WorkspaceService {
  constructor(
    private readonly team: TeamStore,
    private readonly config: Config,
    private readonly clock: Clock,
    /** Runs before a workspace is deleted, to remove what belongs to it elsewhere (its bins). */
    private readonly onDelete: (workspaceId: string) => Promise<void> = async () => undefined,
  ) {}

  /** The caller's role, or 404 when they are not a member (a stranger cannot tell it exists). */
  async requireRole(userId: string, workspaceId: string, minimum: WorkspaceRole) {
    const role = await this.team.getRole(workspaceId, userId);
    if (!role) throw errors.workspaceNotFound();
    if (!roleAtLeast(role, minimum)) throw errors.forbidden();
    return role;
  }

  async create(user: UserRecord, name: string): Promise<WorkspaceView> {
    const workspace: WorkspaceRecord = {
      id: generateWorkspaceId(),
      name,
      createdAt: this.clock(),
    };
    await this.team.createWorkspace(workspace, user.id);
    return workspaceView(workspace, 'owner');
  }

  async list(user: UserRecord): Promise<WorkspaceView[]> {
    const mine = await this.team.listWorkspacesForUser(user.id);
    return mine.map((m) => workspaceView(m.workspace, m.role));
  }

  async get(user: UserRecord, workspaceId: string): Promise<WorkspaceView> {
    const role = await this.requireRole(user.id, workspaceId, 'viewer');
    const workspace = await this.team.getWorkspace(workspaceId);
    if (!workspace) throw errors.workspaceNotFound();
    return workspaceView(workspace, role);
  }

  async rename(user: UserRecord, workspaceId: string, name: string): Promise<WorkspaceView> {
    const role = await this.requireRole(user.id, workspaceId, 'admin');
    await this.team.renameWorkspace(workspaceId, name);
    return this.get(user, workspaceId).then((w) => ({ ...w, role }));
  }

  async remove(user: UserRecord, workspaceId: string) {
    await this.requireRole(user.id, workspaceId, 'owner');
    await this.onDelete(workspaceId);
    await this.team.deleteWorkspace(workspaceId);
  }

  async members(user: UserRecord, workspaceId: string): Promise<MemberView[]> {
    await this.requireRole(user.id, workspaceId, 'viewer');
    return (await this.team.listMembers(workspaceId)).map(memberView);
  }

  async changeRole(
    actor: UserRecord,
    workspaceId: string,
    targetId: string,
    role: WorkspaceRole,
  ): Promise<MemberView> {
    const actorRole = await this.requireRole(actor.id, workspaceId, 'admin');
    const current = await this.team.getRole(workspaceId, targetId);
    if (!current) throw errors.memberNotFound();
    // Only an owner can touch owners or make one; an admin manages everyone below that.
    if ((current === 'owner' || role === 'owner') && actorRole !== 'owner')
      throw errors.forbidden();
    const result = await this.team.setMemberRole(workspaceId, targetId, role);
    if (result === 'not-member') throw errors.memberNotFound();
    if (result === 'last-owner') throw errors.lastOwner();
    const member = (await this.team.listMembers(workspaceId)).find((m) => m.userId === targetId);
    if (!member) throw errors.memberNotFound();
    return memberView(member);
  }

  /** Anyone may leave; removing someone else takes an admin, and an owner to remove an owner. */
  async removeMember(actor: UserRecord, workspaceId: string, targetId: string) {
    if (actor.id === targetId) {
      await this.requireRole(actor.id, workspaceId, 'viewer');
    } else {
      const actorRole = await this.requireRole(actor.id, workspaceId, 'admin');
      const current = await this.team.getRole(workspaceId, targetId);
      if (!current) throw errors.memberNotFound();
      if (current === 'owner' && actorRole !== 'owner') throw errors.forbidden();
    }
    const result = await this.team.removeMember(workspaceId, targetId);
    if (result === 'not-member') throw errors.memberNotFound();
    if (result === 'last-owner') throw errors.lastOwner();
  }

  async invite(
    actor: UserRecord,
    workspaceId: string,
    input: { role: WorkspaceRole; email?: string; ttlSeconds?: number },
  ) {
    const actorRole = await this.requireRole(actor.id, workspaceId, 'admin');
    if (input.role === 'owner' && actorRole !== 'owner') throw errors.forbidden();
    const ttl = input.ttlSeconds ?? DEFAULT_INVITE_TTL_SECONDS;
    if (ttl > MAX_INVITE_TTL_SECONDS) {
      throw errors.invalidRequest(`ttlSeconds must not exceed ${MAX_INVITE_TTL_SECONDS}.`);
    }
    const now = this.clock();
    const token = generateInviteToken();
    const invite: InviteRecord = {
      id: generateInviteId(),
      workspaceId,
      tokenHash: hashToken(token),
      role: input.role,
      email: input.email ? input.email.trim().toLowerCase() : null,
      createdBy: actor.id,
      createdAt: now,
      expiresAt: new Date(now.getTime() + ttl * 1000),
      usedAt: null,
      usedBy: null,
      revokedAt: null,
    };
    await this.team.createInvite(invite);
    const link = `${this.config.PUBLIC_BASE_URL.replace(/\/+$/, '')}/invite#token=${token}`;
    return { ...inviteView(invite), token, link };
  }

  async pendingInvites(actor: UserRecord, workspaceId: string): Promise<InviteView[]> {
    await this.requireRole(actor.id, workspaceId, 'admin');
    return (await this.team.listPendingInvites(workspaceId, this.clock())).map(inviteView);
  }

  async revokeInvite(actor: UserRecord, workspaceId: string, inviteId: string) {
    await this.requireRole(actor.id, workspaceId, 'admin');
    if (!(await this.team.revokeInvite(workspaceId, inviteId, this.clock()))) {
      throw errors.inviteInvalid();
    }
  }

  /** A key that can still authenticate, or null — unknown, revoked and expired look the same. */
  async usableKey(token: string): Promise<ApiKeyRecord | null> {
    return findUsableApiKey(this.team, token, this.clock());
  }

  /**
   * Creates an API key. Keys carry at most the member role whoever asks: they are for programs,
   * and a leaked one must not manage people or mint more keys. Shown once, never stored.
   */
  async createKey(
    actor: UserRecord,
    workspaceId: string,
    input: { name: string; role: 'viewer' | 'member'; ttlSeconds?: number },
  ) {
    await this.requireRole(actor.id, workspaceId, 'admin');
    if (input.ttlSeconds !== undefined && input.ttlSeconds > MAX_API_KEY_TTL_SECONDS) {
      throw errors.invalidRequest(`ttlSeconds must not exceed ${MAX_API_KEY_TTL_SECONDS}.`);
    }
    const now = this.clock();
    const token = generateApiKeyToken();
    const key: ApiKeyRecord = {
      id: generateApiKeyId(),
      workspaceId,
      name: input.name,
      role: input.role,
      tokenHash: hashToken(token),
      createdBy: actor.id,
      createdAt: now,
      expiresAt:
        input.ttlSeconds !== undefined ? new Date(now.getTime() + input.ttlSeconds * 1000) : null,
      revokedAt: null,
    };
    await this.team.createApiKey(key);
    return { ...apiKeyView(key), token };
  }

  async listKeys(actor: UserRecord, workspaceId: string): Promise<ApiKeyView[]> {
    await this.requireRole(actor.id, workspaceId, 'admin');
    return (await this.team.listApiKeys(workspaceId)).map(apiKeyView);
  }

  async revokeKey(actor: UserRecord, workspaceId: string, keyId: string) {
    await this.requireRole(actor.id, workspaceId, 'admin');
    if (!(await this.team.revokeApiKey(workspaceId, keyId, this.clock()))) {
      throw errors.apiKeyInvalid();
    }
  }

  /** What a person sees before accepting. Needs only the token, and says nothing else. */
  async previewInvite(token: string) {
    const invite = await findUsableInvite(this.team, token, this.clock());
    const workspace = invite && (await this.team.getWorkspace(invite.workspaceId));
    if (!invite || !workspace) throw errors.inviteInvalid();
    return {
      workspaceName: workspace.name,
      role: invite.role,
      email: invite.email,
      expiresAt: invite.expiresAt.toISOString(),
    };
  }

  /** A signed-in user joins through an invite. A locked invite only works for its e-mail. */
  async acceptInvite(user: UserRecord, token: string): Promise<WorkspaceView> {
    const now = this.clock();
    const invite = await findUsableInvite(this.team, token, now);
    if (!invite || (invite.email && invite.email !== user.email.toLowerCase())) {
      throw errors.inviteInvalid();
    }
    const result = await this.team.acceptInvite(invite.id, now, { userId: user.id });
    if (result === 'unavailable') throw errors.inviteInvalid();
    if (result === 'already-member') throw errors.alreadyMember();
    const workspace = await this.team.getWorkspace(invite.workspaceId);
    if (!workspace) throw errors.workspaceNotFound();
    return workspaceView(workspace, invite.role);
  }
}
