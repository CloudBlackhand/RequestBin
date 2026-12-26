import { describe, expect, it } from 'vitest';
import { boundaryFromContentType, parseMultipart } from '../../src/modules/requests/multipart';

const CRLF = '\r\n';
const B = 'XyZ123';
const ct = `multipart/form-data; boundary=${B}`;

interface PartInput {
  headers?: string[];
  body?: string | Buffer;
}

function build(parts: PartInput[], boundary = B, tail = `--${boundary}--${CRLF}`): Buffer {
  const chunks: Buffer[] = [];
  for (const part of parts) {
    chunks.push(Buffer.from(`--${boundary}${CRLF}`));
    chunks.push(Buffer.from((part.headers ?? []).map((h) => h + CRLF).join('') + CRLF));
    chunks.push(Buffer.from(part.body ?? ''), Buffer.from(CRLF));
  }
  chunks.push(Buffer.from(tail));
  return Buffer.concat(chunks);
}

const field = (name: string, value: string): PartInput => ({
  headers: [`Content-Disposition: form-data; name="${name}"`],
  body: value,
});

describe('boundaryFromContentType', () => {
  it.each([
    ['multipart/form-data; boundary=abc', 'abc'],
    ['multipart/form-data; boundary="a b:c"', 'a b:c'],
    ['Multipart/Form-Data; Boundary=ABC; charset=utf-8', 'ABC'],
    ['multipart/mixed;boundary=x;foo=bar', 'x'],
    ['multipart/form-data; boundary="we\\"ird"', 'we"ird'],
  ])('reads %j', (header, expected) => {
    expect(boundaryFromContentType(header)).toBe(expected);
  });

  it.each([
    null,
    '',
    'application/json',
    'multipart/form-data',
    'multipart/form-data; boundary=',
    'text/plain; boundary=x',
  ])('finds no boundary in %j', (header) => {
    expect(boundaryFromContentType(header)).toBeNull();
  });
});

describe('parseMultipart', () => {
  it('parses text fields and a text file', () => {
    const body = build([
      field('title', 'Hello'),
      {
        headers: [
          'Content-Disposition: form-data; name="doc"; filename="notes.txt"',
          'Content-Type: text/plain',
        ],
        body: 'line one\r\nline two',
      },
    ]);
    const result = parseMultipart(body, ct);
    expect(result?.truncated).toBe(false);
    expect(result?.parts).toEqual([
      {
        name: 'title',
        filename: null,
        contentType: null,
        sizeBytes: 5,
        headers: { 'content-disposition': 'form-data; name="title"' },
        text: 'Hello',
        textTruncated: false,
      },
      {
        name: 'doc',
        filename: 'notes.txt',
        contentType: 'text/plain',
        sizeBytes: 18,
        headers: {
          'content-disposition': 'form-data; name="doc"; filename="notes.txt"',
          'content-type': 'text/plain',
        },
        text: 'line one\r\nline two',
        textTruncated: false,
      },
    ]);
  });

  it('keeps binary parts byte-accurate without a text value', () => {
    const bytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x00, 0xff, 0xfe]);
    const result = parseMultipart(
      build([
        {
          headers: [
            'Content-Disposition: form-data; name="img"; filename="a.png"',
            'Content-Type: image/png',
          ],
          body: bytes,
        },
      ]),
      ct,
    );
    expect(result?.parts[0]).toMatchObject({
      name: 'img',
      filename: 'a.png',
      contentType: 'image/png',
      sizeBytes: 9,
      text: null,
    });
  });

  it('ignores a preamble and an epilogue', () => {
    const body = Buffer.concat([
      Buffer.from('This is the preamble.\r\n'),
      build([field('a', '1')], B, `--${B}--${CRLF}trailing junk\r\n`),
    ]);
    expect(parseMultipart(body, ct)?.parts.map((p) => p.text)).toEqual(['1']);
  });

  it('accepts a closing delimiter without a final line break', () => {
    expect(parseMultipart(build([field('a', '1')], B, `--${B}--`), ct)?.parts).toHaveLength(1);
  });

  it('handles empty parts and parts without headers', () => {
    const body = Buffer.from(
      `--${B}${CRLF}${CRLF}raw text${CRLF}--${B}${CRLF}Content-Disposition: form-data; name="empty"${CRLF}${CRLF}${CRLF}--${B}--${CRLF}`,
    );
    const result = parseMultipart(body, ct);
    expect(result?.parts[0]).toMatchObject({
      name: null,
      headers: {},
      text: 'raw text',
      sizeBytes: 8,
    });
    expect(result?.parts[1]).toMatchObject({ name: 'empty', sizeBytes: 0, text: '' });
  });

  it('does not split on text that only resembles the boundary', () => {
    const tricky = `--${B}x and --Xy and\r\n--${B}x again`;
    const result = parseMultipart(build([field('a', tricky)]), ct);
    expect(result?.parts).toHaveLength(1);
    expect(result?.parts[0]?.text).toBe(tricky);
  });

  it('works with a quoted boundary containing spaces', () => {
    const boundary = 'a b:c';
    const result = parseMultipart(
      build([field('a', '1')], boundary),
      `multipart/form-data; boundary="${boundary}"`,
    );
    expect(result?.parts).toHaveLength(1);
  });

  it('decodes quoted escapes and RFC 5987 filenames', () => {
    const result = parseMultipart(
      build([
        {
          headers: [
            `Content-Disposition: form-data; name="we\\"ird"; filename*=UTF-8''caf%C3%A9.txt`,
          ],
          body: 'x',
        },
      ]),
      ct,
    );
    expect(result?.parts[0]).toMatchObject({ name: 'we"ird', filename: 'café.txt' });
  });

  it('decodes UTF-8 text values', () => {
    expect(parseMultipart(build([field('a', 'olá \u{1F600}')]), ct)?.parts[0]?.text).toBe(
      'olá \u{1F600}',
    );
  });

  it('truncates long text values but reports the full size', () => {
    const long = 'a'.repeat(20_000);
    const part = parseMultipart(build([field('a', long)]), ct)?.parts[0];
    expect(part?.sizeBytes).toBe(20_000);
    expect(part?.text).toHaveLength(16_384);
    expect(part?.textTruncated).toBe(true);
  });

  it('caps the number of parts', () => {
    const many = Array.from({ length: 150 }, (_, i) => field(`f${i}`, String(i)));
    const result = parseMultipart(build(many), ct);
    expect(result?.parts).toHaveLength(100);
    expect(result?.truncated).toBe(true);
  });

  it.each([
    ['no closing boundary', build([field('a', '1')], B, '')],
    ['no boundary at all', Buffer.from('just some text')],
    ['empty body', Buffer.alloc(0)],
    ['a different boundary', build([field('a', '1')], 'other')],
  ])('returns null for %s', (_name, body) => {
    expect(parseMultipart(body, ct)).toBeNull();
  });

  it('returns null when the content type is not multipart', () => {
    expect(parseMultipart(build([field('a', '1')]), 'application/json')).toBeNull();
    expect(parseMultipart(build([field('a', '1')]), null)).toBeNull();
  });

  it('accepts an immediately closed body with no parts', () => {
    expect(parseMultipart(Buffer.from(`--${B}--${CRLF}`), ct)).toEqual({
      parts: [],
      truncated: false,
    });
  });
});
