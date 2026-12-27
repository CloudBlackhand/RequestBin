import { randomBytes, scrypt, timingSafeEqual, type ScryptOptions } from 'node:crypto';

const R = 8;
const P = 1;
const KEY_BYTES = 32;
const SALT_BYTES = 16;
const MIN_LOG_N = 10;
const MAX_LOG_N = 20;

const derive = (password: string, salt: Buffer, logN: number): Promise<Buffer> => {
  const options: ScryptOptions = {
    N: 2 ** logN,
    r: R,
    p: P,
    // scrypt needs 128 * N * r bytes; leave headroom so the default 32 MiB cap does not bite.
    maxmem: 128 * 2 ** logN * R * 2,
  };
  return new Promise((resolve, reject) =>
    scrypt(password.normalize('NFKC'), salt, KEY_BYTES, options, (err, key) =>
      err ? reject(err) : resolve(key),
    ),
  );
};

interface Parsed {
  logN: number;
  salt: Buffer;
  hash: Buffer;
}

function parse(stored: string): Parsed | null {
  const [scheme, logN, r, p, salt, hash, ...rest] = stored.split('$');
  if (scheme !== 'scrypt' || rest.length > 0 || !logN || !r || !p || !salt || !hash) return null;
  const n = Number(logN);
  if (!Number.isInteger(n) || n < MIN_LOG_N || n > MAX_LOG_N) return null;
  if (Number(r) !== R || Number(p) !== P) return null;
  const saltBytes = Buffer.from(salt, 'base64url');
  const hashBytes = Buffer.from(hash, 'base64url');
  if (saltBytes.length === 0 || hashBytes.length !== KEY_BYTES) return null;
  return { logN: n, salt: saltBytes, hash: hashBytes };
}

/** `scrypt$logN$r$p$salt$hash`: the parameters travel with the hash, so the cost can be raised later. */
export async function hashPassword(password: string, logN: number): Promise<string> {
  const salt = randomBytes(SALT_BYTES);
  const key = await derive(password, salt, logN);
  return `scrypt$${logN}$${R}$${P}$${salt.toString('base64url')}$${key.toString('base64url')}`;
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const parsed = parse(stored);
  if (!parsed) return false;
  const key = await derive(password, parsed.salt, parsed.logN);
  return key.length === parsed.hash.length && timingSafeEqual(key, parsed.hash);
}

/** True when a hash is unreadable or was made with a lower cost than the one configured now. */
export function needsRehash(stored: string, logN: number): boolean {
  const parsed = parse(stored);
  return !parsed || parsed.logN < logN;
}
