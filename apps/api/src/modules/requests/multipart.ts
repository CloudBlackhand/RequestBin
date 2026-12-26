import type { MultipartBody, MultipartPart } from '@requestbin/shared';

const MAX_PARTS = 100;
const MAX_TEXT_CHARS = 16_384;
const CR = 13;
const LF = 10;
const DASH = 45;

const utf8 = new TextDecoder('utf-8', { fatal: true });
const HEADER_END = Buffer.from('\r\n\r\n');

/** Extracts the boundary of a `multipart/*` content type, or null when there is none. */
export function boundaryFromContentType(contentType: string | null): string | null {
  if (!contentType || !/^\s*multipart\/[^;\s]+/i.test(contentType)) return null;
  const match = /;\s*boundary\s*=\s*(?:"((?:[^"\\]|\\.)*)"|([^;\s]+))/i.exec(contentType);
  const boundary = match?.[1] !== undefined ? match[1].replace(/\\(.)/g, '$1') : match?.[2];
  return boundary ? boundary : null;
}

function parameters(header: string): Map<string, string> {
  const result = new Map<string, string>();
  for (const m of header.matchAll(/;\s*([\w*-]+)\s*=\s*(?:"((?:[^"\\]|\\.)*)"|([^;\s]*))/g)) {
    const value = m[2] !== undefined ? m[2].replace(/\\(.)/g, '$1') : (m[3] ?? '');
    result.set(m[1]!.toLowerCase(), value);
  }
  return result;
}

function decodeExtended(value: string): string | null {
  const match = /^([\w-]*)'[^']*'(.*)$/.exec(value);
  if (!match) return null;
  try {
    return decodeURIComponent(match[2]!);
  } catch {
    return null;
  }
}

function decodeText(bytes: Buffer): { text: string | null; truncated: boolean } {
  if (bytes.includes(0)) return { text: null, truncated: false };
  let text: string;
  try {
    text = utf8.decode(bytes);
  } catch {
    return { text: null, truncated: false };
  }
  if (text.length <= MAX_TEXT_CHARS) return { text, truncated: false };
  let cut = MAX_TEXT_CHARS;
  const last = text.charCodeAt(cut - 1);
  if (last >= 0xd800 && last <= 0xdbff) cut -= 1;
  return { text: text.slice(0, cut), truncated: true };
}

function parsePart(bytes: Buffer): MultipartPart | null {
  let headerBlock = '';
  let content: Buffer;
  if (bytes.length >= 2 && bytes[0] === CR && bytes[1] === LF) {
    content = bytes.subarray(2);
  } else {
    const end = bytes.indexOf(HEADER_END);
    if (end === -1) return null;
    headerBlock = bytes.subarray(0, end).toString('utf8');
    content = bytes.subarray(end + HEADER_END.length);
  }

  const headers: Record<string, string> = {};
  for (const line of headerBlock.split('\r\n')) {
    const colon = line.indexOf(':');
    if (colon < 1) continue;
    const name = line.slice(0, colon).trim().toLowerCase();
    const value = line.slice(colon + 1).trim();
    headers[name] = name in headers ? `${headers[name]}, ${value}` : value;
  }

  const disposition = parameters(
    `;${(headers['content-disposition'] ?? '').replace(/^[^;]*/, '')}`,
  );
  const extended = disposition.get('filename*');
  const filename =
    (extended !== undefined ? decodeExtended(extended) : null) ??
    disposition.get('filename') ??
    null;
  const { text, truncated } = decodeText(content);
  return {
    name: disposition.get('name') ?? null,
    filename,
    contentType: headers['content-type'] ?? null,
    sizeBytes: content.length,
    headers,
    text,
    textTruncated: truncated,
  };
}

/**
 * Splits a multipart body into its parts. The stored body is never modified; this is a read-time
 * view. Returns null when the body is not valid multipart, so callers fall back to the raw body.
 */
export function parseMultipart(body: Buffer, contentType: string | null): MultipartBody | null {
  const boundary = boundaryFromContentType(contentType);
  if (!boundary || body.length === 0) return null;

  const delimiter = Buffer.from(`--${boundary}`);
  const lineDelimiter = Buffer.from(`\r\n--${boundary}`);

  /** A delimiter is followed by `--` (closing) or by optional padding and a line break. */
  const isDelimiterEnd = (after: number): boolean => {
    if (body[after] === DASH && body[after + 1] === DASH) return true;
    let i = after;
    while (body[i] === 32 || body[i] === 9) i++;
    return body[i] === CR && body[i + 1] === LF;
  };

  let pos: number;
  for (let from = 0; ;) {
    const i = body.indexOf(delimiter, from);
    if (i === -1) return null;
    const atLineStart = i === 0 || (body[i - 2] === CR && body[i - 1] === LF);
    if (atLineStart && isDelimiterEnd(i + delimiter.length)) {
      pos = i;
      break;
    }
    from = i + 1;
  }

  const parts: MultipartPart[] = [];
  for (;;) {
    let cursor = pos + delimiter.length;
    if (body[cursor] === DASH && body[cursor + 1] === DASH) return { parts, truncated: false };
    while (body[cursor] === 32 || body[cursor] === 9) cursor++;
    cursor += 2;

    let end: number;
    for (let from = cursor - 2; ;) {
      const i = body.indexOf(lineDelimiter, from);
      if (i === -1) return null;
      if (isDelimiterEnd(i + lineDelimiter.length)) {
        end = i;
        break;
      }
      from = i + 1;
    }

    if (parts.length >= MAX_PARTS) return { parts, truncated: true };
    const part = parsePart(body.subarray(cursor, Math.max(cursor, end)));
    if (!part) return null;
    parts.push(part);
    pos = end + 2;
  }
}
