import type { CapturedRequestDetail } from './index';

interface NameValue {
  name: string;
  value: string;
}

export interface HarEntry {
  startedDateTime: string;
  time: number;
  request: {
    method: string;
    url: string;
    httpVersion: string;
    cookies: NameValue[];
    headers: NameValue[];
    queryString: NameValue[];
    postData?: { mimeType: string; text: string; comment?: string };
    headersSize: number;
    bodySize: number;
  };
  response: {
    status: number;
    statusText: string;
    httpVersion: string;
    cookies: NameValue[];
    headers: NameValue[];
    content: { size: number; mimeType: string };
    redirectURL: string;
    headersSize: number;
    bodySize: number;
  };
  cache: Record<string, never>;
  timings: { send: number; wait: number; receive: number };
  comment?: string;
}

export interface Har {
  log: {
    version: '1.2';
    creator: { name: string; version: string };
    entries: HarEntry[];
  };
}

export interface ExportJson {
  format: 'requestbin-export';
  version: 1;
  exportedAt: string;
  bin: { id: string };
  redacted: boolean;
  requests: CapturedRequestDetail[];
}

function parseCookies(headers: Record<string, string[]>): NameValue[] {
  const out: NameValue[] = [];
  for (const [name, values] of Object.entries(headers)) {
    if (name.toLowerCase() !== 'cookie') continue;
    for (const line of values) {
      for (const pair of line.split(';')) {
        const eq = pair.indexOf('=');
        if (eq < 1) continue;
        out.push({ name: pair.slice(0, eq).trim(), value: pair.slice(eq + 1).trim() });
      }
    }
  }
  return out;
}

function entryOf(d: CapturedRequestDetail, origin: string): HarEntry {
  const query = new URLSearchParams();
  const queryString: NameValue[] = [];
  for (const [name, values] of Object.entries(d.query)) {
    for (const value of values) {
      query.append(name, value);
      queryString.push({ name, value });
    }
  }
  const search = query.size ? `?${query}` : '';
  const { body } = d;
  return {
    startedDateTime: d.receivedAt,
    time: 0,
    request: {
      method: d.method,
      url: `${origin}${d.path}${search}`,
      httpVersion: 'HTTP/1.1',
      cookies: parseCookies(d.headers),
      headers: Object.entries(d.headers).flatMap(([name, values]) =>
        values.map((value) => ({ name, value })),
      ),
      queryString,
      ...(body.sizeBytes > 0
        ? {
            postData: {
              mimeType: d.contentType ?? 'application/octet-stream',
              text: body.raw,
              ...(body.encoding === 'base64' ? { comment: 'base64' } : {}),
            },
          }
        : {}),
      headersSize: -1,
      bodySize: body.sizeBytes,
    },
    response: {
      status: 0,
      statusText: '',
      httpVersion: 'HTTP/1.1',
      cookies: [],
      headers: [],
      content: { size: 0, mimeType: 'x-unknown' },
      redirectURL: '',
      headersSize: -1,
      bodySize: -1,
    },
    cache: {},
    timings: { send: 0, wait: 0, receive: 0 },
    ...(d.headersRedacted ? { comment: 'Sensitive header values are redacted.' } : {}),
  };
}

/** Builds a HAR 1.2 log. `captureUrl` supplies the origin; each request keeps its own path. */
export function toHar(
  requests: CapturedRequestDetail[],
  captureUrl: string,
  version = '0.1.0',
): Har {
  const origin = new URL(captureUrl).origin;
  return {
    log: {
      version: '1.2',
      creator: { name: 'RequestBin', version },
      entries: requests.map((r) => entryOf(r, origin)),
    },
  };
}

export function toExportJson(
  requests: CapturedRequestDetail[],
  opts: { binId: string; redacted: boolean; now?: Date },
): ExportJson {
  return {
    format: 'requestbin-export',
    version: 1,
    exportedAt: (opts.now ?? new Date()).toISOString(),
    bin: { id: opts.binId },
    redacted: opts.redacted,
    requests,
  };
}
