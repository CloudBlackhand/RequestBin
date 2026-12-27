import { roleAtLeast, type BinResponse } from '@requestbin/shared';
import type { Config } from '../../config';
import { errors } from '../../lib/errors';
import {
  generateBinId,
  generateManagementToken,
  hashToken,
  parseBearerToken,
  verifyToken,
} from '../../lib/security';
import type { AuthService } from '../auth/auth-service';
import type { TeamStore } from '../storage/team-types';
import { findUsableApiKey } from '../workspaces/workspace-service';
import type { BinRecord, BinStore } from '../storage/types';

const DUMMY_HASH = hashToken('requestbin-dummy-token');

export type Clock = () => Date;

/**
 * Who a credential speaks as. A management token is a bare capability: it proves possession and
 * nothing about anyone, so it has no identity. Users and keys do, and the audit log uses it.
 */
export type BinActor =
  | { type: 'user'; id: string; label: string }
  | { type: 'key'; id: string; label: string }
  | { type: 'token' };

/** What a caller wants to do to a bin. Reading needs a viewer, changing anything needs a member. */
export type Need = 'read' | 'write';

/** The accounts side of authorization, present only when `AUTH_MODE` is not `off`. */
export interface BinAccess {
  auth: AuthService;
  team: TeamStore;
}

export class BinService {
  constructor(
    private readonly store: BinStore,
    private readonly config: Config,
    private readonly clock: Clock,
    private readonly access?: BinAccess,
  ) {}

  captureUrl(binId: string): string {
    return `${this.config.API_BASE_URL.replace(/\/+$/, '')}/b/${binId}`;
  }

  dashboardUrl(binId: string, token: string | null): string {
    const url = `${this.config.PUBLIC_BASE_URL.replace(/\/+$/, '')}/dashboard/${binId}`;
    return token ? `${url}#token=${token}` : url;
  }

  /** An anonymous bin gets a management token; a workspace bin gets none, only its workspace's roles. */
  async create(
    input: { name?: string; ttlSeconds?: number },
    owner?: { workspaceId: string; userId: string | null },
  ) {
    const ttl = input.ttlSeconds ?? this.config.DEFAULT_BIN_TTL_SECONDS;
    if (ttl > this.config.MAX_BIN_TTL_SECONDS) {
      throw errors.invalidRequest(`ttlSeconds must not exceed ${this.config.MAX_BIN_TTL_SECONDS}.`);
    }
    const now = this.clock();
    const token = owner ? null : generateManagementToken();
    const bin: BinRecord = {
      id: generateBinId(),
      name: input.name ?? null,
      managementTokenHash: token ? hashToken(token) : null,
      workspaceId: owner?.workspaceId ?? null,
      createdBy: owner?.userId ?? null,
      createdAt: now,
      expiresAt: new Date(now.getTime() + ttl * 1000),
      deletedAt: null,
      response: null,
    };
    await this.store.createBin(bin);
    return { bin, token };
  }

  /**
   * Who owns a bin about to be created. Anonymous when creation is open and no workspace is asked
   * for. A member key creates in its own workspace, and a key names no user, so `userId` is null.
   */
  async creationOwner(
    authorizationHeader: string | undefined,
    requested: string | undefined,
  ): Promise<
    | {
        workspaceId: string;
        userId: string | null;
        actor: { type: 'user' | 'key'; id: string; label: string };
      }
    | undefined
  > {
    if (!this.access) {
      if (requested) throw errors.invalidRequest('Accounts are not enabled on this install.');
      return undefined;
    }
    const token = parseBearerToken(authorizationHeader);

    if (token?.startsWith('rbk_')) {
      const key = await findUsableApiKey(this.access.team, token, this.clock());
      if (!key) throw errors.signInRequired();
      if (requested && requested !== key.workspaceId) throw errors.workspaceNotFound();
      if (key.role !== 'member') throw errors.forbidden();
      return {
        workspaceId: key.workspaceId,
        userId: null,
        actor: { type: 'key', id: key.id, label: key.name },
      };
    }

    const session = await this.access.auth.authenticate(authorizationHeader);
    if (!requested && this.config.AUTH_MODE !== 'required') return undefined;
    if (!session) throw errors.signInRequired();
    let workspaceId = requested;
    if (!workspaceId) {
      const mine = await this.access.team.listWorkspacesForUser(session.user.id);
      if (mine.length !== 1) {
        throw errors.invalidRequest(
          'workspaceId is required: say which workspace the bin belongs to.',
        );
      }
      workspaceId = mine[0]!.workspace.id;
    }
    const role = await this.access.team.getRole(workspaceId, session.user.id);
    if (!role) throw errors.workspaceNotFound();
    if (!roleAtLeast(role, 'member')) throw errors.forbidden();
    return {
      workspaceId,
      userId: session.user.id,
      actor: { type: 'user', id: session.user.id, label: session.user.email },
    };
  }

  now(): Date {
    return this.clock();
  }

  /** Public capture access: unknown and deleted bins are indistinguishable. */
  async getForCapture(binId: string): Promise<BinRecord> {
    const bin = await this.store.getBin(binId);
    if (!bin || bin.deletedAt) throw errors.binNotFound();
    if (bin.expiresAt <= this.clock()) throw errors.binExpired();
    return bin;
  }

  /**
   * Management access. A management token opens the one anonymous bin it belongs to. A session opens
   * a workspace bin when its user has a big enough role there. Whatever the reason a caller is not
   * let in, an unknown bin and a bin that is not theirs both yield 401, so ids cannot be probed.
   */
  async authorize(
    binId: string,
    authorizationHeader: string | undefined,
    need: Need,
  ): Promise<{ bin: BinRecord; actor: BinActor }> {
    const bin = await this.store.getBin(binId);
    const token = parseBearerToken(authorizationHeader);

    if (token?.startsWith('rbs_') && this.access) {
      const session = await this.access.auth.authenticate(authorizationHeader);
      const role =
        bin?.workspaceId && session
          ? await this.access.team.getRole(bin.workspaceId, session.user.id)
          : null;
      if (!bin || !role) throw errors.unauthorized();
      if (!roleAtLeast(role, need === 'read' ? 'viewer' : 'member')) throw errors.forbidden();
      return {
        bin: this.assertLive(bin),
        actor: { type: 'user', id: session!.user.id, label: session!.user.email },
      };
    }

    if (token?.startsWith('rbk_') && this.access) {
      const key = await findUsableApiKey(this.access.team, token, this.clock());
      const role = key && bin && bin.workspaceId === key.workspaceId ? key.role : null;
      if (!bin || !role) throw errors.unauthorized();
      if (!roleAtLeast(role, need === 'read' ? 'viewer' : 'member')) throw errors.forbidden();
      return {
        bin: this.assertLive(bin),
        actor: { type: 'key', id: key!.id, label: key!.name },
      };
    }

    const valid = verifyToken(token ?? '', bin?.managementTokenHash ?? DUMMY_HASH);
    if (!token || !bin || !bin.managementTokenHash || !valid) throw errors.unauthorized();
    return { bin: this.assertLive(bin), actor: { type: 'token' } };
  }

  private assertLive(bin: BinRecord): BinRecord {
    if (bin.deletedAt) throw errors.binDeleted();
    if (bin.expiresAt <= this.clock()) throw errors.binExpired();
    return bin;
  }

  async setResponse(binId: string, response: BinResponse | null) {
    await this.store.setBinResponse(binId, response);
  }

  async delete(binId: string) {
    await this.store.markBinDeleted(binId, this.clock());
  }
}
