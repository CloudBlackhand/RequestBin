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
    owner?: { workspaceId: string; userId: string },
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
  ): Promise<BinRecord> {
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
      return this.assertLive(bin);
    }

    if (token?.startsWith('rbk_') && this.access) {
      const key = await findUsableApiKey(this.access.team, token, this.clock());
      const role = key && bin && bin.workspaceId === key.workspaceId ? key.role : null;
      if (!bin || !role) throw errors.unauthorized();
      if (!roleAtLeast(role, need === 'read' ? 'viewer' : 'member')) throw errors.forbidden();
      return this.assertLive(bin);
    }

    const valid = verifyToken(token ?? '', bin?.managementTokenHash ?? DUMMY_HASH);
    if (!token || !bin || !bin.managementTokenHash || !valid) throw errors.unauthorized();
    return this.assertLive(bin);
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
