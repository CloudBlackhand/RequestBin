import { describe, expect, it } from 'vitest';
import {
  createRequestIdFactory,
  generateBinId,
  generateManagementToken,
  hashToken,
  parseBearerToken,
  verifyToken,
} from '../../src/lib/security';

describe('security helpers', () => {
  it('generates bin ids with at least 128 bits of entropy', () => {
    const id = generateBinId();
    expect(id).toMatch(/^bin_[A-Za-z0-9_-]{32}$/);
    expect(new Set(Array.from({ length: 1000 }, generateBinId)).size).toBe(1000);
  });

  it('generates management tokens distinct from bin ids', () => {
    const token = generateManagementToken();
    expect(token).toMatch(/^mgt_[A-Za-z0-9_-]{43}$/);
  });

  it('verifies tokens against their hash in constant-time form', () => {
    const token = generateManagementToken();
    const hash = hashToken(token);
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(verifyToken(token, hash)).toBe(true);
    expect(verifyToken(token + 'x', hash)).toBe(false);
    expect(verifyToken('', hash)).toBe(false);
  });

  it('parses bearer tokens strictly', () => {
    expect(parseBearerToken('Bearer abc')).toBe('abc');
    expect(parseBearerToken('bearer abc')).toBe('abc');
    expect(parseBearerToken('Basic abc')).toBeNull();
    expect(parseBearerToken('Bearer')).toBeNull();
    expect(parseBearerToken(undefined)).toBeNull();
  });

  it('creates request ids that sort in creation order, even within one millisecond', () => {
    const next = createRequestIdFactory(() => 1_700_000_000_000);
    const ids = Array.from({ length: 50 }, next);
    expect(ids).toEqual([...ids].sort());
    expect(new Set(ids).size).toBe(50);
  });

  it('keeps request ids monotonic if the clock goes backwards', () => {
    let t = 2000;
    const next = createRequestIdFactory(() => t);
    const a = next();
    t = 1000;
    const b = next();
    expect(b > a).toBe(true);
  });
});
