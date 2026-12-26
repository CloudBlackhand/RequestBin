import type { CapturedRequestDetail } from '@requestbin/shared';
import { describe, expect, it } from 'vitest';
import { requestToCurl } from '@/lib/curl';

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

describe('requestToCurl', () => {
  it('rebuilds method, URL with query, headers and body', () => {
    expect(requestToCurl(detail(), CAPTURE_URL)).toBe(
      [
        `curl -X POST 'http://api.test:3001/b/bin_x/hooks/stripe?source=local&tag=a&tag=b+c' \\`,
        `  -H 'content-type: application/json' \\`,
        `  -H 'x-debug: one' \\`,
        `  -H 'x-debug: two' \\`,
        `  --data-raw '{"a":1}'`,
      ].join('\n'),
    );
  });

  it('drops headers curl sets itself', () => {
    const out = requestToCurl(detail(), CAPTURE_URL);
    expect(out).not.toMatch(/host:|content-length:/i);
  });

  it('omits -X for GET and has no body flag without a body', () => {
    const out = requestToCurl(
      detail({
        method: 'GET',
        query: {},
        headers: {},
        body: {
          raw: '',
          encoding: 'utf8',
          parsed: null,
          isJson: false,
          sizeBytes: 0,
          multipart: null,
        },
      }),
      CAPTURE_URL,
    );
    expect(out).toBe(`curl 'http://api.test:3001/b/bin_x/hooks/stripe'`);
  });

  it('uses -I for HEAD', () => {
    const out = requestToCurl(detail({ method: 'HEAD', query: {}, headers: {} }), CAPTURE_URL);
    expect(out.startsWith(`curl -I 'http://api.test:3001/`)).toBe(true);
  });

  it('escapes single quotes in header values and bodies', () => {
    const out = requestToCurl(
      detail({
        headers: { 'x-note': [`it's`] },
        body: {
          raw: `{"q":"it's"}`,
          encoding: 'utf8',
          parsed: null,
          isJson: false,
          sizeBytes: 12,
          multipart: null,
        },
      }),
      CAPTURE_URL,
    );
    expect(out).toContain(`-H 'x-note: it'\\''s'`);
    expect(out).toContain(`--data-raw '{"q":"it'\\''s"}'`);
  });

  it('keeps redacted values as an obvious placeholder', () => {
    const out = requestToCurl(detail({ headers: { authorization: ['[REDACTED]'] } }), CAPTURE_URL);
    expect(out).toContain(`-H 'authorization: [REDACTED]'`);
  });

  it('pipes base64 bodies through base64 -d into --data-binary', () => {
    const out = requestToCurl(
      detail({
        headers: {},
        body: {
          raw: 'AAEC',
          encoding: 'base64',
          parsed: null,
          isJson: false,
          sizeBytes: 3,
          multipart: null,
        },
      }),
      CAPTURE_URL,
    );
    expect(out.startsWith(`printf '%s' 'AAEC' | base64 -d | curl -X POST`)).toBe(true);
    expect(out.endsWith(`--data-binary @-`)).toBe(true);
  });
});
