import { describe, expect, it } from 'vitest';
import { hashPassword, needsRehash, verifyPassword } from '../../src/lib/password';

const LOW = 10;

describe('password hashing', () => {
  it('verifies the right password and rejects a wrong one', async () => {
    const stored = await hashPassword('correct horse battery', LOW);
    expect(await verifyPassword('correct horse battery', stored)).toBe(true);
    expect(await verifyPassword('correct horse batterz', stored)).toBe(false);
    expect(await verifyPassword('', stored)).toBe(false);
  });

  it('keeps the parameters with the hash and never the password', async () => {
    const stored = await hashPassword('s3cret-passphrase', LOW);
    expect(stored).toMatch(/^scrypt\$10\$8\$1\$[A-Za-z0-9_-]+\$[A-Za-z0-9_-]+$/);
    expect(stored).not.toContain('s3cret');
  });

  it('salts every hash', async () => {
    const [a, b] = await Promise.all([
      hashPassword('same-password-1', LOW),
      hashPassword('same-password-1', LOW),
    ]);
    expect(a).not.toBe(b);
  });

  it('handles unicode and long passwords', async () => {
    const unicode = 'pässwörd-日本語-🔐-1234';
    expect(await verifyPassword(unicode, await hashPassword(unicode, LOW))).toBe(true);
    const long = 'x'.repeat(128);
    expect(await verifyPassword(long, await hashPassword(long, LOW))).toBe(true);
  });

  it('answers false, never throws, for a stored value it cannot read', async () => {
    for (const junk of [
      '',
      'plain',
      'scrypt$x$8$1$a$b',
      'scrypt$10$8$1$only-four',
      'bcrypt$10$8$1$a$b',
    ]) {
      expect(await verifyPassword('anything-at-all', junk)).toBe(false);
    }
  });

  it('refuses parameters that would let a stored hash exhaust memory', async () => {
    expect(await verifyPassword('anything-at-all', 'scrypt$30$8$1$c2FsdA$aGFzaA')).toBe(false);
  });

  it('says when a hash was made with weaker parameters than configured', async () => {
    const weak = await hashPassword('another-passphrase', 10);
    expect(needsRehash(weak, 10)).toBe(false);
    expect(needsRehash(weak, 12)).toBe(true);
    expect(needsRehash('garbage', 10)).toBe(true);
  });
});
