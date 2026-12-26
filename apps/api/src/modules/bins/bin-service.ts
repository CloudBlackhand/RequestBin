import type { BinResponse } from '@requestbin/shared';
import type { Config } from '../../config';
import { errors } from '../../lib/errors';
import {
  generateBinId,
  generateManagementToken,
  hashToken,
  parseBearerToken,
  verifyToken,
} from '../../lib/security';
import type { BinRecord, BinStore } from '../storage/types';

const DUMMY_HASH = hashToken('requestbin-dummy-token');

export type Clock = () => Date;

export class BinService {
  constructor(
    private readonly store: BinStore,
    private readonly config: Config,
    private readonly clock: Clock,
  ) {}

  captureUrl(binId: string): string {
    return `${this.config.API_BASE_URL.replace(/\/+$/, '')}/b/${binId}`;
  }

  dashboardUrl(binId: string, token: string): string {
    return `${this.config.PUBLIC_BASE_URL.replace(/\/+$/, '')}/dashboard/${binId}#token=${token}`;
  }

  async create(input: { name?: string; ttlSeconds?: number }) {
    const ttl = input.ttlSeconds ?? this.config.DEFAULT_BIN_TTL_SECONDS;
    if (ttl > this.config.MAX_BIN_TTL_SECONDS) {
      throw errors.invalidRequest(`ttlSeconds must not exceed ${this.config.MAX_BIN_TTL_SECONDS}.`);
    }
    const now = this.clock();
    const token = generateManagementToken();
    const bin: BinRecord = {
      id: generateBinId(),
      name: input.name ?? null,
      managementTokenHash: hashToken(token),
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

  /** Management access: bad token and unknown bin both yield 401. */
  async authorize(binId: string, authorizationHeader: string | undefined): Promise<BinRecord> {
    const token = parseBearerToken(authorizationHeader);
    const bin = await this.store.getBin(binId);
    const valid = verifyToken(token ?? '', bin?.managementTokenHash ?? DUMMY_HASH);
    if (!token || !bin || !valid) throw errors.unauthorized();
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
