export interface StoredBin {
  id: string;
  token: string;
  name: string | null;
  captureUrl: string;
  createdAt: string;
  expiresAt: string;
  gone?: 'deleted';
}

const KEY = 'requestbin:bins';
const MAX_STORED = 20;

function read(): StoredBin[] {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    return Array.isArray(parsed) ? (parsed as StoredBin[]) : [];
  } catch {
    return [];
  }
}

export const listStoredBins = (): StoredBin[] =>
  read().filter((b) => !b.gone && Date.parse(b.expiresAt) > Date.now());

export const getStoredBin = (id: string): StoredBin | undefined => read().find((b) => b.id === id);

export function saveBin(bin: StoredBin): void {
  const rest = read().filter((b) => b.id !== bin.id);
  localStorage.setItem(KEY, JSON.stringify([bin, ...rest].slice(0, MAX_STORED)));
}

export function markBinDeleted(id: string): void {
  localStorage.setItem(
    KEY,
    JSON.stringify(read().map((b) => (b.id === id ? { ...b, gone: 'deleted' as const } : b))),
  );
}

export function forgetBin(id: string): void {
  localStorage.setItem(KEY, JSON.stringify(read().filter((b) => b.id !== id)));
}

export function tokenFromHash(hash: string, prefixes: string[] = ['mgt_']): string | null {
  const value = new URLSearchParams(hash.replace(/^#/, '')).get('token');
  if (!value) return null;
  return prefixes.some((p) => value.startsWith(p)) && /^[a-z]+_[A-Za-z0-9_-]+$/.test(value)
    ? value
    : null;
}

const REPLAY_TARGET_KEY = 'requestbin:replayTarget';

export function recallReplayTarget(): string | null {
  try {
    return localStorage.getItem(REPLAY_TARGET_KEY);
  } catch {
    return null;
  }
}

export function rememberReplayTarget(target: string): void {
  try {
    if (target) localStorage.setItem(REPLAY_TARGET_KEY, target);
  } catch {
    // Storage can be unavailable (private mode); the target is just not remembered.
  }
}
