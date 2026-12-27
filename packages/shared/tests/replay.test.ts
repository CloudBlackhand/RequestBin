import type { CapturedRequestDetail } from '../src';
import { describe, expect, it } from 'vitest';
import { ReplayError, isAlreadyReplayed, planReplay, REPLAY_HEADER } from '../src';

const text = (b: Uint8Array | undefined) => new TextDecoder().decode(b);

const CAPTURE_URL = 'http://api.test:3001/b/bin_x';

const detail = (over: Partial<CapturedRequestDetail> = {}): CapturedRequestDetail => ({
  id: 'req_1',
  binId: 'bin_x',
  method: 'POST',
  path: '/b/bin_x/hooks/stripe',
  query: { source: ['local'], tag: ['a', 'b c'] },
  headers: {
    host: ['api.test:3001'],
    'content-length': ['7'],
    'content-type': ['application/json'],
    'x-debug': ['one', 'two'],
  },
  headersRedacted: false,
  contentType: 'application/json',
  userAgent: null,
  body: {
    raw: '{"a":1}',
    encoding: 'utf8',
    parsed: { a: 1 },
    isJson: true,
    sizeBytes: 7,
    multipart: null,
  },
  receivedAt: '2026-12-24T18:00:00.000Z',
  source: { ip: null },
  ...over,
});

const plan = (over: Partial<CapturedRequestDetail> = {}, options = {}) =>
  planReplay(detail(over), CAPTURE_URL, { target: 'http://localhost:3000/hooks', ...options });

describe('planReplay', () => {
  it('appends the captured sub-path and query to the target', () => {
    expect(plan().url).toBe('http://localhost:3000/hooks/hooks/stripe?source=local&tag=a&tag=b+c');
  });

  it('sends exactly to the target with --exact', () => {
    expect(plan({}, { exact: true }).url).toBe('http://localhost:3000/hooks');
  });

  it('handles a capture without a sub-path and a trailing slash on the target', () => {
    const p = planReplay(detail({ path: '/b/bin_x', query: {} }), CAPTURE_URL, {
      target: 'http://localhost:3000/in/',
    });
    expect(p.url).toBe('http://localhost:3000/in');
  });

  it('keeps the target query and adds the captured one', () => {
    const p = planReplay(detail({ path: '/b/bin_x', query: { a: ['1'] } }), CAPTURE_URL, {
      target: 'http://localhost:3000/in?key=k',
    });
    expect(p.url).toBe('http://localhost:3000/in?key=k&a=1');
  });

  it('keeps the original method, body and ordinary headers', () => {
    const p = plan();
    expect(p.method).toBe('POST');
    expect(text(p.body)).toBe('{"a":1}');
    expect(p.headers).toContainEqual(['content-type', 'application/json']);
    expect(p.headers.filter(([name]) => name === 'x-debug')).toHaveLength(2);
  });

  it('drops headers the HTTP client must set itself', () => {
    const names = plan().headers.map(([name]) => name);
    expect(names).not.toContain('host');
    expect(names).not.toContain('content-length');
  });

  it('tags the request so it can be recognised as a replay', () => {
    expect(plan().headers).toContainEqual([REPLAY_HEADER, 'req_1']);
    expect(isAlreadyReplayed(detail({ headers: { [REPLAY_HEADER]: ['req_0'] } }))).toBe(true);
    expect(isAlreadyReplayed(detail())).toBe(false);
  });

  it('never sends credentials unless asked, and reports what it skipped', () => {
    const p = plan({
      headers: {
        authorization: ['[REDACTED]'],
        cookie: ['[REDACTED]'],
        'x-api-key': ['real-looking-secret'],
        'content-type': ['text/plain'],
      },
    });
    const names = p.headers.map(([name]) => name);
    expect(names).not.toContain('authorization');
    expect(names).not.toContain('cookie');
    expect(names).not.toContain('x-api-key');
    expect(p.skippedSensitive.sort()).toEqual(['authorization', 'cookie', 'x-api-key']);
  });

  it('sends credentials with --include-sensitive', () => {
    const p = plan({ headers: { authorization: ['Bearer abc'] } }, { includeSensitive: true });
    expect(p.headers).toContainEqual(['authorization', 'Bearer abc']);
    expect(p.skippedSensitive).toEqual([]);
  });

  it('refuses to send a captured redacted value as if it were real', () => {
    const p = plan({ headers: { 'x-custom': ['[REDACTED]'] } }, { includeSensitive: true });
    expect(p.headers.map(([name]) => name)).not.toContain('x-custom');
  });

  it('decodes base64 bodies back to the original bytes', () => {
    const p = plan({
      body: {
        raw: 'AAEC',
        encoding: 'base64',
        parsed: null,
        isJson: false,
        sizeBytes: 3,
        multipart: null,
      },
    });
    expect([...(p.body ?? [])]).toEqual([0, 1, 2]);
  });

  it('applies overrides for method, headers and body', () => {
    const p = plan(
      {},
      {
        method: 'put',
        headers: { 'Content-Type': 'text/plain', 'X-New': '1' },
        data: 'override',
      },
    );
    expect(p.method).toBe('PUT');
    expect(text(p.body)).toBe('override');
    expect(p.headers.filter(([name]) => name === 'content-type')).toEqual([
      ['content-type', 'text/plain'],
    ]);
    expect(p.headers).toContainEqual(['x-new', '1']);
  });

  it('drops the body for GET and HEAD', () => {
    expect(plan({ method: 'GET' }).body).toBeUndefined();
    expect(plan({}, { method: 'HEAD' }).body).toBeUndefined();
  });

  it.each(['ftp://localhost/x', 'localhost:3000', 'not a url'])(
    'rejects the target %j',
    (target) => {
      expect(() => plan({}, { target })).toThrow(ReplayError);
    },
  );

  it('refuses a target that points back at the same bin', () => {
    expect(() => plan({}, { target: 'http://api.test:3001/b/bin_x/loop' })).toThrow(/loop/i);
    expect(() => plan({}, { target: 'http://API.test:3001/b/bin_x' })).toThrow(/loop/i);
    expect(plan({}, { target: 'http://api.test:3001/b/bin_other' }).url).toContain('bin_other');
  });
});
