import { describe, expect, it } from 'vitest';
import { binResponseSchema, RESPONSE_LIMITS } from '../src';

const parse = (input: unknown) => binResponseSchema.safeParse(input);
const issues = (input: unknown) => {
  const result = parse(input);
  return result.success ? [] : result.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`);
};

describe('binResponseSchema', () => {
  it('applies defaults for everything except the status', () => {
    expect(parse({ status: 201 }).data).toEqual({
      status: 201,
      headers: {},
      body: '',
      delayMs: 0,
    });
  });

  it('accepts a full configuration and lowercases header names', () => {
    const result = parse({
      status: 418,
      headers: { 'Content-Type': 'application/json', 'X-Request-Id': 'abc' },
      body: '{"ok":true}',
      delayMs: 250,
    });
    expect(result.data).toEqual({
      status: 418,
      headers: { 'content-type': 'application/json', 'x-request-id': 'abc' },
      body: '{"ok":true}',
      delayMs: 250,
    });
  });

  it.each([100, 199, 600, 200.5, '200'])('rejects status %s', (status) => {
    expect(parse({ status }).success).toBe(false);
  });

  it('bounds the delay', () => {
    expect(parse({ status: 200, delayMs: RESPONSE_LIMITS.maxDelayMs }).success).toBe(true);
    expect(parse({ status: 200, delayMs: RESPONSE_LIMITS.maxDelayMs + 1 }).success).toBe(false);
    expect(parse({ status: 200, delayMs: -1 }).success).toBe(false);
  });

  it('bounds the body in bytes, not characters', () => {
    const atLimit = 'a'.repeat(RESPONSE_LIMITS.maxBodyBytes);
    expect(parse({ status: 200, body: atLimit }).success).toBe(true);
    expect(parse({ status: 200, body: `${atLimit}a` }).success).toBe(false);
    const multibyte = '\u00e9'.repeat(RESPONSE_LIMITS.maxBodyBytes / 2 + 1);
    expect(parse({ status: 200, body: multibyte }).success).toBe(false);
  });

  it.each([
    'set-cookie',
    'Set-Cookie',
    'location',
    'content-length',
    'transfer-encoding',
    'connection',
    'host',
    'content-security-policy',
    'x-content-type-options',
    'strict-transport-security',
    'access-control-allow-origin',
    'Access-Control-Allow-Credentials',
  ])('rejects the managed header %s', (name) => {
    expect(issues({ status: 200, headers: { [name]: 'x' } })).toEqual([
      expect.stringContaining('is not allowed'),
    ]);
  });

  it.each(['bad name', 'bad:name', '', 'caf\u00e9'])('rejects the header name %j', (name) => {
    expect(parse({ status: 200, headers: { [name]: 'x' } }).success).toBe(false);
  });

  it.each(['a\r\nSet-Cookie: x=1', 'a\nb', 'a\u0000b', 'caf\u00e9', '\u{1F600}'])(
    'rejects the header value %j',
    (value) => {
      expect(parse({ status: 200, headers: { 'x-a': value } }).success).toBe(false);
    },
  );

  it('rejects duplicate header names that differ only by case', () => {
    expect(issues({ status: 200, headers: { 'X-A': '1', 'x-a': '2' } })).toEqual([
      expect.stringContaining('duplicate'),
    ]);
  });

  it('limits the number and size of headers', () => {
    const many = Object.fromEntries(
      Array.from({ length: RESPONSE_LIMITS.maxHeaders + 1 }, (_, i) => [`x-h${i}`, '1']),
    );
    expect(parse({ status: 200, headers: many }).success).toBe(false);
    const long = 'a'.repeat(RESPONSE_LIMITS.maxHeaderValueLength + 1);
    expect(parse({ status: 200, headers: { 'x-a': long } }).success).toBe(false);
  });

  it('rejects characters PostgreSQL cannot store in a body', () => {
    expect(parse({ status: 200, body: 'a\u0000b' }).success).toBe(false);
    expect(parse({ status: 200, body: 'a\ud800b' }).success).toBe(false);
    expect(parse({ status: 200, body: '\u{1F600}' }).success).toBe(true);
  });

  it('requires an empty body for 204 and 304', () => {
    expect(parse({ status: 204, body: 'x' }).success).toBe(false);
    expect(parse({ status: 304, body: 'x' }).success).toBe(false);
    expect(parse({ status: 204 }).success).toBe(true);
  });

  it('rejects unknown keys', () => {
    expect(parse({ status: 200, extra: 1 }).success).toBe(false);
  });
});
