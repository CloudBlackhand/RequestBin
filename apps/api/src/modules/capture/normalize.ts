export interface NormalizedBody {
  raw: string;
  encoding: 'utf8' | 'base64';
  parsed: unknown;
  isJson: boolean;
  sizeBytes: number;
}

const utf8 = new TextDecoder('utf-8', { fatal: true });

// PostgreSQL text/jsonb cannot hold NUL characters, so they are never stored as text.
const NUL = String.fromCharCode(0);
// JSON.stringify writes lone surrogates as escapes (valid pairs stay literal) and jsonb rejects them.
const UNSTORABLE_JSON_ESCAPE = /(?<!\\)(?:\\\\)*\\u(?:0000|d[89a-f][0-9a-f]{2})/i;
const REPLACEMENT_CHAR = String.fromCharCode(0xfffd);

const stripNul = (value: string): string => value.replaceAll(NUL, REPLACEMENT_CHAR);

export function headersFromRaw(rawHeaders: readonly string[]): Record<string, string[]> {
  const headers: Record<string, string[]> = Object.create(null) as Record<string, string[]>;
  for (let i = 0; i + 1 < rawHeaders.length; i += 2) {
    const name = (rawHeaders[i] as string).toLowerCase();
    (headers[name] ??= []).push(rawHeaders[i + 1] as string);
  }
  return { ...headers };
}

export function parseQuery(url: string): Record<string, string[]> {
  const index = url.indexOf('?');
  if (index === -1) return {};
  const query: Record<string, string[]> = Object.create(null) as Record<string, string[]>;
  for (const [key, value] of new URLSearchParams(url.slice(index + 1))) {
    (query[stripNul(key)] ??= []).push(stripNul(value));
  }
  return { ...query };
}

export function pathFromUrl(url: string): string {
  const index = url.indexOf('?');
  return index === -1 ? url : url.slice(0, index);
}

const looksLikeJson = (contentType: string | null, text: string): boolean =>
  /json/i.test(contentType ?? '') || /^\s*[[{]/.test(text);

const asBase64 = (body: Buffer): NormalizedBody => ({
  raw: body.toString('base64'),
  encoding: 'base64',
  parsed: null,
  isJson: false,
  sizeBytes: body.length,
});

export function normalizeBody(
  body: Buffer | undefined,
  contentType: string | null,
): NormalizedBody {
  if (!body || body.length === 0) {
    return { raw: '', encoding: 'utf8', parsed: null, isJson: false, sizeBytes: 0 };
  }
  let text: string;
  try {
    text = utf8.decode(body);
  } catch {
    return asBase64(body);
  }
  if (text.includes(NUL)) return asBase64(body);
  if (looksLikeJson(contentType, text)) {
    try {
      const parsed = JSON.parse(text) as unknown;
      if (UNSTORABLE_JSON_ESCAPE.test(JSON.stringify(parsed))) throw new Error('unstorable JSON');
      return { raw: text, encoding: 'utf8', parsed, isJson: true, sizeBytes: body.length };
    } catch {
      /* malformed JSON is kept as plain text */
    }
  }
  return { raw: text, encoding: 'utf8', parsed: null, isJson: false, sizeBytes: body.length };
}
