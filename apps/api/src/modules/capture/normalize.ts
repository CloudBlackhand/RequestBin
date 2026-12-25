export interface NormalizedBody {
  raw: string;
  encoding: 'utf8' | 'base64';
  parsed: unknown;
  isJson: boolean;
  sizeBytes: number;
}

const utf8 = new TextDecoder('utf-8', { fatal: true });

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
  const query: Record<string, string[]> = {};
  if (index === -1) return query;
  for (const [key, value] of new URLSearchParams(url.slice(index + 1))) {
    (query[key] ??= []).push(value);
  }
  return query;
}

export function pathFromUrl(url: string): string {
  const index = url.indexOf('?');
  return index === -1 ? url : url.slice(0, index);
}

const looksLikeJson = (contentType: string | null, text: string): boolean =>
  /json/i.test(contentType ?? '') || /^\s*[[{]/.test(text);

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
    return {
      raw: body.toString('base64'),
      encoding: 'base64',
      parsed: null,
      isJson: false,
      sizeBytes: body.length,
    };
  }
  if (looksLikeJson(contentType, text)) {
    try {
      return {
        raw: text,
        encoding: 'utf8',
        parsed: JSON.parse(text) as unknown,
        isJson: true,
        sizeBytes: body.length,
      };
    } catch {
      /* malformed JSON is kept as plain text */
    }
  }
  return { raw: text, encoding: 'utf8', parsed: null, isJson: false, sizeBytes: body.length };
}
