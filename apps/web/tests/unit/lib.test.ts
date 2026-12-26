import type { RequestSummary } from '@requestbin/shared';
import { describe, expect, it } from 'vitest';
import { sampleCurl } from '@/lib/curl';
import {
  dayLabel,
  formatBytes,
  formatRelative,
  formatRemaining,
  groupByDay,
  matchesSearch,
  mergeSummaries,
  reconcileSummaries,
} from '@/lib/format';
import { prettyJson, tokenizeJson } from '@/lib/json-highlight';
import { SseParser, StreamError, toStreamEvent } from '@/lib/sse';
import {
  forgetBin,
  getStoredBin,
  listStoredBins,
  markBinDeleted,
  saveBin,
  tokenFromHash,
  type StoredBin,
} from '@/lib/storage';

const summary = (id: string, over: Partial<RequestSummary> = {}): RequestSummary => ({
  id,
  method: 'POST',
  path: '/b/bin_x',
  contentType: 'application/json',
  sizeBytes: 10,
  receivedAt: '2026-12-24T18:00:00.000Z',
  ...over,
});

describe('format helpers', () => {
  it('formats byte sizes', () => {
    expect(formatBytes(0)).toBe('0 B');
    expect(formatBytes(1023)).toBe('1023 B');
    expect(formatBytes(2048)).toBe('2.0 KB');
    expect(formatBytes(50 * 1024)).toBe('50 KB');
    expect(formatBytes(3 * 1024 * 1024)).toBe('3.0 MB');
  });

  it('formats remaining time and returns null once expired', () => {
    const now = Date.parse('2026-12-24T18:00:00Z');
    expect(formatRemaining('2026-12-25T18:00:00Z', now)).toBe('1d 0h');
    expect(formatRemaining('2026-12-24T23:41:00Z', now)).toBe('5h 41m');
    expect(formatRemaining('2026-12-24T18:12:30Z', now)).toBe('12m');
    expect(formatRemaining('2026-12-24T18:00:45Z', now)).toBe('45s');
    expect(formatRemaining('2026-12-24T18:00:00Z', now)).toBeNull();
    expect(formatRemaining('2026-12-23T18:00:00Z', now)).toBeNull();
  });

  it('formats relative time', () => {
    const now = Date.parse('2026-12-24T18:00:00Z');
    expect(formatRelative('2026-12-24T17:59:58Z', now)).toBe('just now');
    expect(formatRelative('2026-12-24T17:59:00Z', now)).toBe('1m ago');
    expect(formatRelative('2026-12-24T15:00:00Z', now)).toBe('3h ago');
    expect(formatRelative('2026-12-22T18:00:00Z', now)).toBe('2d ago');
  });

  it('labels days and groups newest-first lists', () => {
    const now = new Date(2026, 11, 24, 12, 0, 0);
    const at = (d: number, h = 10) => new Date(2026, 11, d, h).toISOString();
    expect(dayLabel(at(24), now)).toBe('Today');
    expect(dayLabel(at(23), now)).toBe('Yesterday');
    const groups = groupByDay(
      [
        { receivedAt: at(24, 11), n: 1 },
        { receivedAt: at(24, 9), n: 2 },
        { receivedAt: at(23), n: 3 },
        { receivedAt: at(20), n: 4 },
      ],
      now,
    );
    expect(groups.map((g) => [g.label, g.items.length])).toEqual([
      ['Today', 2],
      ['Yesterday', 1],
      [dayLabel(at(20), now), 1],
    ]);
  });

  it('filters by method, path, content type and id, case-insensitively', () => {
    const item = summary('req_1', {
      method: 'PUT',
      path: '/b/bin_x/Hooks/Stripe',
      contentType: 'text/plain',
    });
    expect(matchesSearch(item, '')).toBe(true);
    expect(matchesSearch(item, 'put')).toBe(true);
    expect(matchesSearch(item, 'stripe')).toBe(true);
    expect(matchesSearch(item, 'TEXT/')).toBe(true);
    expect(matchesSearch(item, 'delete')).toBe(false);
  });

  it('merges summaries without duplicates, newest id first', () => {
    const merged = mergeSummaries(
      [summary('req_b'), summary('req_a')],
      [summary('req_c'), summary('req_b', { sizeBytes: 99 })],
    );
    expect(merged.map((m) => m.id)).toEqual(['req_c', 'req_b', 'req_a']);
    expect(merged[1]?.sizeBytes).toBe(10);
  });
});

describe('reconcileSummaries', () => {
  const ids = (list: RequestSummary[]) => list.map((r) => r.id);
  const items = (...names: string[]) => names.map((n) => summary('req_' + n));

  it('drops items inside the fetched range that the server no longer has', () => {
    const result = reconcileSummaries(items('e', 'd', 'c', 'b'), items('e', 'c'), true);
    expect(ids(result)).toEqual(['req_e', 'req_c', 'req_b']);
  });

  it('clears everything when the whole bin is now empty', () => {
    expect(reconcileSummaries(items('c', 'b', 'a'), [], false)).toEqual([]);
  });

  it('treats a complete page as the whole truth, including older items', () => {
    const result = reconcileSummaries(items('c', 'b', 'a'), items('c'), false);
    expect(ids(result)).toEqual(['req_c']);
  });

  it('keeps older items it cannot speak for when the page is not the whole bin', () => {
    const result = reconcileSummaries(items('z', 'y', 'b', 'a'), items('z', 'y'), true);
    expect(ids(result)).toEqual(['req_z', 'req_y', 'req_b', 'req_a']);
  });

  it('adds what arrived while the stream was not connected', () => {
    const result = reconcileSummaries(items('b', 'a'), items('d', 'c', 'b', 'a'), false);
    expect(ids(result)).toEqual(['req_d', 'req_c', 'req_b', 'req_a']);
  });

  it('keeps items newer than the page and ids seen live while it loaded', () => {
    expect(ids(reconcileSummaries(items('z', 'b'), items('c', 'b'), false))).toEqual([
      'req_z',
      'req_c',
      'req_b',
    ]);
    expect(ids(reconcileSummaries(items('a'), [], false, new Set(['req_a'])))).toEqual(['req_a']);
  });

  it('refreshes the data of items that are still there', () => {
    const result = reconcileSummaries(items('a'), [summary('req_a', { sizeBytes: 99 })], false);
    expect(result[0]?.sizeBytes).toBe(99);
  });
});

describe('tokenizeJson', () => {
  const sample = '{\n  "a": [1, -2.5e3, true, false, null, "x\\"y"],\n  "b": {}\n}';

  it('never loses or alters characters', () => {
    expect(
      tokenizeJson(sample)
        .map((t) => t.text)
        .join(''),
    ).toBe(sample);
  });

  it('classifies tokens', () => {
    const kinds = (text: string) =>
      tokenizeJson(text)
        .filter((t) => t.kind !== 'space')
        .map((t) => [t.kind, t.text]);
    expect(kinds('{"k": "v"}')).toEqual([
      ['punct', '{'],
      ['key', '"k"'],
      ['punct', ': '.trim()],
      ['string', '"v"'],
      ['punct', '}'],
    ]);
    expect(kinds('[1,true,null]').map(([k]) => k)).toEqual([
      'punct',
      'number',
      'punct',
      'bool',
      'punct',
      'null',
      'punct',
    ]);
  });

  it('passes through unexpected text instead of dropping it', () => {
    const text = '{"a": <script>alert(1)</script>}';
    expect(
      tokenizeJson(text)
        .map((t) => t.text)
        .join(''),
    ).toBe(text);
  });

  it('pretty-prints parsed values and falls back to raw text', () => {
    expect(prettyJson('{"a":1}', { a: 1 })).toBe('{\n  "a": 1\n}');
    expect(prettyJson('raw', undefined)).toBe('raw');
  });
});

describe('StreamError', () => {
  it('keeps the status and the API error code', () => {
    const err = new StreamError(410, 'BIN_DELETED');
    expect(err.status).toBe(410);
    expect(err.code).toBe('BIN_DELETED');
    expect(new StreamError(502).code).toBeUndefined();
  });
});

describe('SseParser', () => {
  it('parses messages split across arbitrary chunks and ignores comments', () => {
    const p = new SseParser();
    expect(p.push('retry: 3000\n\nevent: rea')).toEqual([]);
    expect(p.push('dy\ndata: {"binId":"b"}\n\n: ping\n\n')).toEqual([
      { event: 'ready', data: '{"binId":"b"}' },
    ]);
  });

  it('handles CRLF and multi-line data', () => {
    const p = new SseParser();
    expect(p.push('event: request\r\ndata: a\r\ndata: b\r\n\r\n')).toEqual([
      { event: 'request', data: 'a\nb' },
    ]);
  });

  it('maps messages to typed events and rejects malformed payloads', () => {
    expect(toStreamEvent({ event: 'cleared', data: '{}' })).toEqual({ type: 'cleared' });
    expect(toStreamEvent({ event: 'expired', data: '{}' })).toEqual({ type: 'expired' });
    expect(
      toStreamEvent({ event: 'request', data: JSON.stringify(summary('req_1')) }),
    ).toMatchObject({
      type: 'request',
    });
    expect(toStreamEvent({ event: 'request', data: '{oops' })).toBeNull();
    expect(toStreamEvent({ event: 'whatever', data: '' })).toBeNull();
  });
});

describe('access token handling', () => {
  it('extracts a well-formed token from the URL fragment', () => {
    expect(tokenFromHash('#token=mgt_abc-DEF_123')).toBe('mgt_abc-DEF_123');
  });

  it('rejects missing or malformed tokens', () => {
    expect(tokenFromHash('')).toBeNull();
    expect(tokenFromHash('#token=')).toBeNull();
    expect(tokenFromHash('#token=abc')).toBeNull();
    expect(tokenFromHash('#token=mgt_ok&x=1')).toBe('mgt_ok');
    expect(tokenFromHash('#token=mgt_<script>')).toBeNull();
  });
});

describe('sampleCurl', () => {
  it('quotes the URL safely', () => {
    expect(sampleCurl("http://x/b/it's")).toContain(`'http://x/b/it'\\''s?source=local'`);
  });
});

describe('stored bins', () => {
  const bin = (id: string, over: Partial<StoredBin> = {}): StoredBin => ({
    id,
    token: 'mgt_x',
    name: null,
    captureUrl: `http://x/b/${id}`,
    createdAt: '2026-12-24T18:00:00.000Z',
    expiresAt: new Date(Date.now() + 3600_000).toISOString(),
    ...over,
  });

  it('lists live bins only, newest first, and hides deleted or expired ones', () => {
    localStorage.clear();
    saveBin(bin('live'));
    saveBin(bin('old', { expiresAt: '2020-01-01T00:00:00.000Z' }));
    saveBin(bin('gone'));
    markBinDeleted('gone');
    expect(listStoredBins().map((b) => b.id)).toEqual(['live']);
    expect(getStoredBin('gone')?.gone).toBe('deleted');
  });

  it('forgets a bin and caps the stored list', () => {
    localStorage.clear();
    for (let i = 0; i < 25; i++) saveBin(bin(`b${i}`));
    expect(listStoredBins()).toHaveLength(20);
    forgetBin('b24');
    expect(getStoredBin('b24')).toBeUndefined();
  });

  it('survives corrupted storage', () => {
    localStorage.setItem('requestbin:bins', '{not json');
    expect(listStoredBins()).toEqual([]);
  });
});
