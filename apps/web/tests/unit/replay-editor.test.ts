import type { CapturedRequestDetail } from '@requestbin/shared';
import { describe, expect, it } from 'vitest';
import {
  buildEditedRequest,
  initialEditor,
  parseHeaderLines,
  targetToRemember,
} from '@/lib/replay-editor';
import { planToCurl } from '@/lib/curl';

const CAPTURE_URL = 'http://api.test:3001/b/bin_x';

const detail = (over: Partial<CapturedRequestDetail> = {}): CapturedRequestDetail => ({
  id: 'req_1',
  binId: 'bin_x',
  method: 'POST',
  path: '/b/bin_x/hooks/stripe',
  query: { source: ['local'] },
  headers: {
    host: ['api.test:3001'],
    'content-length': ['7'],
    'content-type': ['application/json'],
    authorization: ['Bearer sk_live_1'],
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

describe('initialEditor', () => {
  it('starts from the captured request without credentials, host or length', () => {
    const e = initialEditor(detail(), CAPTURE_URL, null);
    expect(e.method).toBe('POST');
    expect(e.url).toBe('');
    expect(e.headersText).toBe('content-type: application/json\nx-debug: one\nx-debug: two');
    expect(e.bodyText).toBe('{"a":1}');
    expect(e.binaryBody).toBe(false);
    expect(e.skippedSensitive).toEqual(['authorization']);
  });

  it('prefills the url from the remembered target, with the captured sub-path and query', () => {
    const e = initialEditor(detail(), CAPTURE_URL, 'http://localhost:3000/hooks');
    expect(e.url).toBe('http://localhost:3000/hooks/hooks/stripe?source=local');
  });

  it('ignores a remembered target that points back at the bin', () => {
    expect(initialEditor(detail(), CAPTURE_URL, CAPTURE_URL).url).toBe('');
  });

  it('does not offer a binary body for editing', () => {
    const e = initialEditor(
      detail({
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
      null,
    );
    expect(e.binaryBody).toBe(true);
    expect(e.bodyText).toBe('');
  });

  it('never carries a redacted value into the editor', () => {
    const e = initialEditor(
      detail({ headersRedacted: true, headers: { 'x-api-key': ['[REDACTED]'], accept: ['*/*'] } }),
      CAPTURE_URL,
      null,
    );
    expect(e.headersText).toBe('accept: */*');
    expect(e.skippedSensitive).toEqual(['x-api-key']);
  });
});

describe('parseHeaderLines', () => {
  it('parses name: value lines, ignores blanks and keeps colons in values', () => {
    expect(parseHeaderLines('a: 1\n\n  B :  two: three  \n')).toEqual({
      headers: [
        ['a', '1'],
        ['B', 'two: three'],
      ],
    });
  });

  it('reports the first bad line', () => {
    expect(parseHeaderLines('ok: 1\nnocolon')).toEqual({
      error: 'Header line 2 needs the form "Name: value".',
    });
    expect(parseHeaderLines('bad name: 1')).toEqual({
      error: 'Header line 1 has an invalid name.',
    });
    expect(parseHeaderLines('x: a\u0000b')).toEqual({
      error: 'Header line 1 has an invalid value.',
    });
  });
});

describe('buildEditedRequest', () => {
  const state = (over = {}) => ({
    ...initialEditor(detail(), CAPTURE_URL, null),
    url: 'http://localhost:3000/hook',
    ...over,
  });
  const build = (s = state(), d = detail()) => buildEditedRequest(s, d, CAPTURE_URL);

  it('uses exactly what was edited and adds the replay marker', () => {
    const r = build(state({ method: 'put', headersText: 'x-one: 1', bodyText: 'edited' }));
    expect(r).toMatchObject({ ok: true });
    if (!r.ok) throw new Error();
    expect(r.plan.method).toBe('PUT');
    expect(r.plan.url).toBe('http://localhost:3000/hook');
    expect(r.plan.headers).toEqual([
      ['x-one', '1'],
      ['x-requestbin-replay', 'req_1'],
    ]);
    expect(new TextDecoder().decode(r.plan.body)).toBe('edited');
  });

  it('drops the body for GET and HEAD, and for an empty body', () => {
    for (const method of ['GET', 'HEAD']) {
      const r = build(state({ method }));
      expect(r.ok && r.plan.body).toBeUndefined();
    }
    const empty = build(state({ bodyText: '' }));
    expect(empty.ok && empty.plan.body).toBeUndefined();
  });

  it('sends a binary body unchanged', () => {
    const d = detail({
      body: {
        raw: 'AAEC',
        encoding: 'base64',
        parsed: null,
        isJson: false,
        sizeBytes: 3,
        multipart: null,
      },
    });
    const r = buildEditedRequest(
      { ...initialEditor(d, CAPTURE_URL, null), url: 'http://localhost:3000/' },
      d,
      CAPTURE_URL,
    );
    expect(r.ok && [...r.plan.body!]).toEqual([0, 1, 2]);
  });

  it('refuses a missing url, a bad scheme, the bin itself, and bad headers or methods', () => {
    expect(build(state({ url: '' }))).toEqual({ ok: false, error: 'Enter the URL to send to.' });
    expect(build(state({ url: 'ftp://x/' }))).toMatchObject({ ok: false });
    expect(build(state({ url: `${CAPTURE_URL}/again` }))).toMatchObject({
      ok: false,
      error: expect.stringContaining('loop'),
    });
    expect(build(state({ headersText: 'nope' }))).toMatchObject({ ok: false });
    expect(build(state({ method: 'GE T' }))).toMatchObject({ ok: false });
  });

  it('lets the user add a credential header on purpose', () => {
    const r = build(state({ headersText: 'authorization: Bearer mine' }));
    expect(r.ok && r.plan.headers).toContainEqual(['authorization', 'Bearer mine']);
  });
});

describe('planToCurl', () => {
  const BS = String.fromCharCode(92);
  const Q = `'${BS}''`;
  const plan = (over = {}) => ({
    method: 'POST',
    url: "http://localhost:3000/it's",
    headers: [['x-a', "it's"]] as [string, string][],
    body: new TextEncoder().encode("{'a':1}"),
    skippedSensitive: [],
    ...over,
  });

  it('quotes everything for a POSIX shell', () => {
    expect(planToCurl(plan())).toBe(
      [
        `curl -X POST 'http://localhost:3000/it${Q}s' ${BS}`,
        `  -H 'x-a: it${Q}s' ${BS}`,
        `  --data-raw '{${Q}a${Q}:1}'`,
      ].join('\n'),
    );
  });

  it('omits -X for GET, uses -I for HEAD, and has no data without a body', () => {
    expect(planToCurl(plan({ method: 'GET', body: undefined, headers: [] }))).toBe(
      `curl 'http://localhost:3000/it${Q}s'`,
    );
    expect(planToCurl(plan({ method: 'HEAD', body: undefined, headers: [] }))).toContain(
      'curl -I ',
    );
  });

  it('pipes a binary body through base64', () => {
    const out = planToCurl(plan({ body: Uint8Array.from([0, 255, 1]), headers: [] }));
    expect(out).toBe(
      `printf '%s' 'AP8B' | base64 -d | curl -X POST 'http://localhost:3000/it${Q}s' ${BS}\n  --data-binary @-`,
    );
  });
});

describe('targetToRemember', () => {
  it('drops the captured sub-path and query so the next prefill does not repeat them', () => {
    expect(
      targetToRemember('http://localhost:3000/hooks/hooks/stripe?source=local', detail()),
    ).toBe('http://localhost:3000/hooks');
    expect(targetToRemember('http://localhost:3000/hooks/stripe', detail())).toBe(
      'http://localhost:3000',
    );
  });

  it('keeps a hand-written path and ignores junk', () => {
    expect(targetToRemember('http://localhost:3000/other?x=1#h', detail())).toBe(
      'http://localhost:3000/other',
    );
    expect(targetToRemember('not a url', detail())).toBe('');
  });
});
