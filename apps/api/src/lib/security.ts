import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

const BIN_ID_BYTES = 24;
const TOKEN_BYTES = 32;

export const generateBinId = (): string => `bin_${randomBytes(BIN_ID_BYTES).toString('base64url')}`;

export const generateManagementToken = (): string =>
  `mgt_${randomBytes(TOKEN_BYTES).toString('base64url')}`;

export const generateUserId = (): string => `usr_${randomBytes(12).toString('base64url')}`;

export const generateWorkspaceId = (): string => `wsp_${randomBytes(12).toString('base64url')}`;

export const generateInviteId = (): string => `inv_${randomBytes(12).toString('base64url')}`;

/** The secret half of an invite link. Only its hash is stored. */
export const generateInviteToken = (): string =>
  `rbi_${randomBytes(TOKEN_BYTES).toString('base64url')}`;

export const generateApiKeyId = (): string => `key_${randomBytes(12).toString('base64url')}`;

/** The secret half of an API key. Only its hash is stored. */
export const generateApiKeyToken = (): string =>
  `rbk_${randomBytes(TOKEN_BYTES).toString('base64url')}`;

export const generateAuditEntryId = (): string => `aud_${randomBytes(12).toString('base64url')}`;

export const generateShareId = (): string => `shr_${randomBytes(12).toString('base64url')}`;

/** The secret half of a share link. Only its hash is stored. */
export const generateShareToken = (): string =>
  `rbsh_${randomBytes(TOKEN_BYTES).toString('base64url')}`;

export const generateSessionId = (): string => `ses_${randomBytes(12).toString('base64url')}`;

export const generateSessionToken = (): string =>
  `rbs_${randomBytes(TOKEN_BYTES).toString('base64url')}`;

export const hashToken = (token: string): string =>
  createHash('sha256').update(token).digest('hex');

export function verifyToken(token: string, expectedHash: string): boolean {
  const actual = Buffer.from(hashToken(token), 'hex');
  const expected = Buffer.from(expectedHash, 'hex');
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

export function parseBearerToken(header: string | undefined): string | null {
  const match = /^Bearer\s+(\S+)$/i.exec(header ?? '');
  return match?.[1] ?? null;
}

export function createRequestIdFactory(now: () => number = Date.now) {
  let lastMs = 0;
  let seq = 0;
  return (): string => {
    const ms = Math.max(now(), lastMs);
    seq = ms === lastMs ? seq + 1 : 0;
    lastMs = ms;
    const rand = randomBytes(5).toString('hex');
    return `req_${ms.toString(36).padStart(9, '0')}${seq.toString(36).padStart(4, '0')}${rand}`;
  };
}
