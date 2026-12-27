import { describe, expect, it } from 'vitest';
import { toExportJson, toHar, type CapturedRequestDetail } from '../src';

function detail(over: Partial<CapturedRequestDetail> = {}): CapturedRequestDetail {
  return {
    id: 'req_1',
    binId: 'bin_1',
    method: 'POST',
    path: '/b/bin_1/hooks/pay',
    query: { a: ['1', '2'], b: ['x y'] },
    headers: { 'content-type': ['application/json'], 'x-multi': ['one', 'two'] },
    headersRedacted: false,
    contentType: 'application/json',
    userAgent: 'curl/8',
    body: {
      raw: '{"ok":true}',
      encoding: 'utf8',
      parsed: { ok: true },
      isJson: true,
      sizeBytes: 11,
      multipart: null,
    },
    receivedAt: '2026-01-02T03:04:05.000Z',
    source: { ip: '203.0.113.9' },
    ...over,
  };
}

const URL_BASE = 'http://localhost:3001/b/bin_1';

describe('toHar', () => {
  it('builds a HAR 1.2 log with one entry per request', () => {
    const har = toHar([detail(), detail({ id: 'req_2' })], URL_BASE);
    expect(har.log.version).toBe('1.2');
    expect(har.log.creator.name).toBe('RequestBin');
    expect(har.log.entries).toHaveLength(2);
  });

  it('maps method, absolute url, start time, headers and query string', () => {
    const [entry] = toHar([detail()], URL_BASE).log.entries;
    expect(entry!.startedDateTime).toBe('2026-01-02T03:04:05.000Z');
    expect(entry!.request.method).toBe('POST');
    expect(entry!.request.url).toBe('http://localhost:3001/b/bin_1/hooks/pay?a=1&a=2&b=x+y');
    expect(entry!.request.headers).toEqual([
      { name: 'content-type', value: 'application/json' },
      { name: 'x-multi', value: 'one' },
      { name: 'x-multi', value: 'two' },
    ]);
    expect(entry!.request.queryString).toEqual([
      { name: 'a', value: '1' },
      { name: 'a', value: '2' },
      { name: 'b', value: 'x y' },
    ]);
  });

  it('carries the body as postData with the byte size', () => {
    const [entry] = toHar([detail()], URL_BASE).log.entries;
    expect(entry!.request.bodySize).toBe(11);
    expect(entry!.request.postData).toEqual({ mimeType: 'application/json', text: '{"ok":true}' });
  });

  it('omits postData for an empty body and bodySize is 0', () => {
    const empty = detail({
      method: 'GET',
      body: {
        raw: '',
        encoding: 'utf8',
        parsed: null,
        isJson: false,
        sizeBytes: 0,
        multipart: null,
      },
      contentType: null,
    });
    const [entry] = toHar([empty], URL_BASE).log.entries;
    expect(entry!.request.postData).toBeUndefined();
    expect(entry!.request.bodySize).toBe(0);
  });

  it('keeps a binary body as base64 and says so', () => {
    const bin = detail({
      contentType: 'application/octet-stream',
      body: {
        raw: 'AAEC',
        encoding: 'base64',
        parsed: null,
        isJson: false,
        sizeBytes: 3,
        multipart: null,
      },
    });
    const [entry] = toHar([bin], URL_BASE).log.entries;
    expect(entry!.request.postData).toEqual({
      mimeType: 'application/octet-stream',
      text: 'AAEC',
      comment: 'base64',
    });
  });

  it('never invents a response: status 0 and empty content', () => {
    const [entry] = toHar([detail()], URL_BASE).log.entries;
    expect(entry!.response.status).toBe(0);
    expect(entry!.response.content.size).toBe(0);
  });

  it('exposes redaction in the entry comment so nobody mistakes it for real values', () => {
    const [entry] = toHar(
      [detail({ headersRedacted: true, headers: { authorization: ['[REDACTED]'] } })],
      URL_BASE,
    ).log.entries;
    expect(entry!.comment).toMatch(/redacted/i);
    expect(entry!.request.headers[0]!.value).toBe('[REDACTED]');
  });

  it('parses cookies out of the cookie header', () => {
    const [entry] = toHar([detail({ headers: { cookie: ['a=1; b=two'] } })], URL_BASE).log.entries;
    expect(entry!.request.cookies).toEqual([
      { name: 'a', value: '1' },
      { name: 'b', value: 'two' },
    ]);
  });

  it('survives JSON round-trip (what gets written to disk)', () => {
    const har = toHar([detail()], URL_BASE);
    expect(JSON.parse(JSON.stringify(har))).toEqual(har);
  });
});

describe('toExportJson', () => {
  it('wraps the requests with format, version, bin and redaction state', () => {
    const out = toExportJson([detail()], { binId: 'bin_1', redacted: true, now: new Date(0) });
    expect(out).toMatchObject({
      format: 'requestbin-export',
      version: 1,
      exportedAt: '1970-01-01T00:00:00.000Z',
      bin: { id: 'bin_1' },
      redacted: true,
    });
    expect(out.requests).toHaveLength(1);
    expect(out.requests[0]!.id).toBe('req_1');
  });
});
