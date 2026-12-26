import { describe, expect, it } from 'vitest';
import {
  headersFromRaw,
  normalizeBody,
  parseQuery,
  pathFromUrl,
} from '../../src/modules/capture/normalize';

describe('headersFromRaw', () => {
  it('lowercases names and preserves repeated headers in order', () => {
    expect(headersFromRaw(['X-A', '1', 'x-a', '2', 'Content-Type', 'text/plain'])).toEqual({
      'x-a': ['1', '2'],
      'content-type': ['text/plain'],
    });
  });

  it('is safe against prototype-polluting header names', () => {
    const h = headersFromRaw(['__proto__', 'x', 'constructor', 'y']);
    expect(Object.keys(h)).toEqual(expect.arrayContaining(['constructor']));
    expect(({} as Record<string, unknown>).x).toBeUndefined();
  });
});

describe('parseQuery / pathFromUrl', () => {
  it('preserves repeated parameters and empty values', () => {
    expect(parseQuery('/b/x?a=1&a=2&b=&c')).toEqual({ a: ['1', '2'], b: [''], c: [''] });
  });

  it('decodes percent-encoding and plus signs', () => {
    expect(parseQuery('/b/x?q=a%20b+c')).toEqual({ q: ['a b c'] });
  });

  it('returns an empty object without a query string', () => {
    expect(parseQuery('/b/x')).toEqual({});
  });

  it('strips the query string from the path', () => {
    expect(pathFromUrl('/b/x/y?z=1')).toBe('/b/x/y');
    expect(pathFromUrl('/b/x')).toBe('/b/x');
  });
});

describe('normalizeBody', () => {
  it('handles missing and empty bodies', () => {
    for (const body of [undefined, Buffer.alloc(0)]) {
      expect(normalizeBody(body, null)).toEqual({
        raw: '',
        encoding: 'utf8',
        parsed: null,
        isJson: false,
        sizeBytes: 0,
      });
    }
  });

  it('parses valid JSON and keeps the exact raw text', () => {
    const raw = '{ "a" :  1 }';
    expect(normalizeBody(Buffer.from(raw), 'application/json')).toMatchObject({
      raw,
      parsed: { a: 1 },
      isJson: true,
    });
  });

  it('detects JSON objects and arrays even with a text content type', () => {
    expect(normalizeBody(Buffer.from('[1,2]'), 'text/plain').isJson).toBe(true);
  });

  it('does not treat bare scalars with a non-JSON content type as JSON', () => {
    expect(normalizeBody(Buffer.from('123'), 'text/plain').isJson).toBe(false);
    expect(normalizeBody(Buffer.from('123'), 'application/json').isJson).toBe(true);
  });

  it('falls back to raw text for malformed JSON', () => {
    expect(normalizeBody(Buffer.from('{oops'), 'application/json')).toMatchObject({
      raw: '{oops',
      isJson: false,
      parsed: null,
    });
  });

  it('measures size in bytes, not characters', () => {
    expect(normalizeBody(Buffer.from('ação'), 'text/plain').sizeBytes).toBe(6);
  });

  it('base64-encodes bodies that are not valid UTF-8', () => {
    const bytes = Buffer.from([0xc3, 0x28, 0xff]);
    const result = normalizeBody(bytes, 'application/octet-stream');
    expect(result.encoding).toBe('base64');
    expect(Buffer.from(result.raw, 'base64')).toEqual(bytes);
  });
});

describe('hostile input', () => {
  it('handles __proto__ and constructor as ordinary query keys', () => {
    const q = parseQuery('/b/x?__proto__=a&__proto__=b&constructor=c');
    expect(JSON.parse(JSON.stringify(q))).toEqual({
      ['__proto__']: ['a', 'b'],
      constructor: ['c'],
    });
    expect(({} as Record<string, unknown>).push).toBeUndefined();
  });

  it('replaces NUL characters in query values, which PostgreSQL cannot store', () => {
    expect(parseQuery('/b/x?a=%00b&%00k=1')).toEqual({ a: ['\uFFFDb'], '\uFFFDk': ['1'] });
  });

  it('stores bodies containing NUL as base64', () => {
    const result = normalizeBody(Buffer.from('a\u0000b'), 'text/plain');
    expect(result.encoding).toBe('base64');
    expect(Buffer.from(result.raw, 'base64').toString()).toBe('a\u0000b');
  });

  it('does not keep parsed JSON that contains NUL escapes', () => {
    const text = String.raw`{"a":"\u0000"}`;
    const result = normalizeBody(Buffer.from(text), 'application/json');
    expect(result).toMatchObject({ raw: text, isJson: false, parsed: null });
  });

  it('does not keep parsed JSON that contains unpaired surrogate escapes', () => {
    for (const text of [
      String.raw`{"a":"\ud800"}`,
      String.raw`{"\udc00":1}`,
      String.raw`["x\ud83d"]`,
    ]) {
      const result = normalizeBody(Buffer.from(text), 'application/json');
      expect(result).toMatchObject({ raw: text, isJson: false, parsed: null });
    }
  });

  it('keeps parsed JSON with valid surrogate pairs and escaped backslash text', () => {
    const pair = normalizeBody(Buffer.from(String.raw`{"a":"\ud83d\ude00"}`), 'application/json');
    expect(pair).toMatchObject({ isJson: true, parsed: { a: '\u{1F600}' } });
    const literal = normalizeBody(
      Buffer.from(String.raw`{"a":"\\ud800 \\u0000"}`),
      'application/json',
    );
    expect(literal).toMatchObject({ isJson: true, parsed: { a: String.raw`\ud800 \u0000` } });
  });
});
