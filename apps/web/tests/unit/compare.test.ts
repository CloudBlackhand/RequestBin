import { REDACTED_VALUE, type CapturedRequestDetail } from '@requestbin/shared';
import { describe, expect, it } from 'vitest';
import { collapseUnchanged, describeGap, diffBody, diffEntries, diffSummary } from '@/lib/compare';

const detail = (over: Partial<CapturedRequestDetail> = {}): CapturedRequestDetail => ({
  id: 'req_1',
  binId: 'bin_x',
  method: 'POST',
  path: '/b/bin_x/hooks',
  query: {},
  headers: {},
  headersRedacted: false,
  contentType: 'application/json',
  userAgent: 'curl/8',
  body: {
    raw: '{"a":1}',
    encoding: 'utf8',
    parsed: { a: 1 },
    isJson: true,
    sizeBytes: 7,
    multipart: null,
  },
  receivedAt: '2026-12-24T18:00:00.000Z',
  source: { ip: '10.0.0.1' },
  ...over,
});

const body = (over: Partial<CapturedRequestDetail['body']>): CapturedRequestDetail['body'] => ({
  ...detail().body,
  ...over,
});

const json = (value: unknown): CapturedRequestDetail['body'] => {
  const raw = JSON.stringify(value);
  return body({ raw, parsed: value, isJson: true, sizeBytes: raw.length });
};

const text = (raw: string): CapturedRequestDetail['body'] =>
  body({ raw, parsed: null, isJson: false, sizeBytes: raw.length });

describe('diffEntries', () => {
  it('marks same, changed, added and removed entries, sorted by name', () => {
    const rows = diffEntries(
      { b: ['1'], a: ['x'], gone: ['1'] },
      { b: ['1'], a: ['y'], fresh: ['1'] },
    );
    expect(rows.map((r) => [r.name, r.status])).toEqual([
      ['a', 'changed'],
      ['b', 'same'],
      ['fresh', 'added'],
      ['gone', 'removed'],
    ]);
    expect(rows[0]).toMatchObject({ a: ['x'], b: ['y'] });
    expect(rows[2]).toMatchObject({ a: null, b: ['1'] });
  });

  it('treats repeated values as part of the comparison, order included', () => {
    expect(diffEntries({ t: ['a', 'b'] }, { t: ['a', 'b'] })[0]?.status).toBe('same');
    expect(diffEntries({ t: ['a', 'b'] }, { t: ['b', 'a'] })[0]?.status).toBe('changed');
    expect(diffEntries({ t: ['a'] }, { t: ['a', 'a'] })[0]?.status).toBe('changed');
  });

  it('can ignore the case of names, for headers', () => {
    const rows = diffEntries({ 'Content-Type': ['a'] }, { 'content-type': ['a'] }, true);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ name: 'content-type', status: 'same' });
    expect(diffEntries({ A: ['1'] }, { a: ['1'] })).toHaveLength(2);
  });

  it('does not claim redacted values are equal or different', () => {
    const rows = diffEntries(
      { authorization: [REDACTED_VALUE], x: ['1'] },
      { authorization: [REDACTED_VALUE], x: ['1'] },
    );
    expect(rows.find((r) => r.name === 'authorization')?.status).toBe('hidden');
    expect(rows.find((r) => r.name === 'x')?.status).toBe('same');
    expect(
      diffEntries({ authorization: [REDACTED_VALUE] }, { authorization: ['Bearer x'] })[0]?.status,
    ).toBe('hidden');
  });

  it('still reports a redacted header that exists on one side only', () => {
    expect(diffEntries({}, { cookie: [REDACTED_VALUE] })[0]?.status).toBe('added');
  });

  it('is empty for two empty maps', () => {
    expect(diffEntries({}, {})).toEqual([]);
  });
});

describe('diffSummary', () => {
  it('lists the fields that identify a request and flags the ones that differ', () => {
    const rows = diffSummary(
      detail(),
      detail({
        method: 'PUT',
        path: '/b/bin_x/hooks',
        source: { ip: '10.0.0.2' },
        receivedAt: '2026-12-24T18:02:03.000Z',
      }),
    );
    const byLabel = Object.fromEntries(rows.map((r) => [r.label, r]));
    expect(byLabel.Method).toMatchObject({ a: 'POST', b: 'PUT', changed: true });
    expect(byLabel.Path).toMatchObject({ changed: false });
    expect(byLabel.Source).toMatchObject({ a: '10.0.0.1', b: '10.0.0.2', changed: true });
    expect(byLabel['Content type']).toMatchObject({ changed: false });
  });

  it('shows missing values as a dash and compares sizes in bytes', () => {
    const rows = diffSummary(
      detail({ userAgent: null }),
      detail({ userAgent: 'x', body: json({ a: 1, b: 2 }) }),
    );
    const byLabel = Object.fromEntries(rows.map((r) => [r.label, r]));
    expect(byLabel['User agent']).toMatchObject({ a: '—', b: 'x', changed: true });
    expect(byLabel.Size?.changed).toBe(true);
  });
});

describe('diffBody', () => {
  it('reports identical bodies', () => {
    expect(diffBody(json({ a: 1 }), json({ a: 1 }))).toEqual({ kind: 'identical' });
    expect(diffBody(text('same'), text('same'))).toEqual({ kind: 'identical' });
  });

  it('diffs JSON by path, including nesting and arrays', () => {
    const d = diffBody(
      json({ id: 1, user: { name: 'ana', tags: ['a', 'b'] }, old: true }),
      json({ id: 1, user: { name: 'bia', tags: ['a', 'b', 'c'] }, fresh: 1 }),
    );
    expect(d.kind).toBe('json');
    if (d.kind !== 'json') return;
    const rows = Object.fromEntries(d.rows.map((r) => [r.path, r]));
    expect(rows.id).toMatchObject({ status: 'same', a: '1', b: '1' });
    expect(rows['user.name']).toMatchObject({ status: 'changed', a: '"ana"', b: '"bia"' });
    expect(rows['user.tags[0]']?.status).toBe('same');
    expect(rows['user.tags[2]']).toMatchObject({ status: 'added', a: null, b: '"c"' });
    expect(rows.old).toMatchObject({ status: 'removed', a: 'true', b: null });
    expect(rows.fresh?.status).toBe('added');
  });

  it('tells a changed type apart from a changed value', () => {
    const d = diffBody(json({ n: 1 }), json({ n: '1' }));
    if (d.kind !== 'json') throw new Error('expected json');
    expect(d.rows[0]).toMatchObject({ path: 'n', status: 'changed', a: '1', b: '"1"' });
  });

  it('handles empty containers, null and root scalars', () => {
    const d = diffBody(json({ a: [], b: {}, c: null }), json({ a: [1], b: {}, c: null }));
    if (d.kind !== 'json') throw new Error('expected json');
    const rows = Object.fromEntries(d.rows.map((r) => [r.path, r]));
    expect(rows.a).toMatchObject({ status: 'removed', a: '[]' });
    expect(rows['a[0]']?.status).toBe('added');
    expect(rows.b?.status).toBe('same');
    expect(rows.c).toMatchObject({ status: 'same', a: 'null' });

    const root = diffBody(json(1), json(2));
    if (root.kind !== 'json') throw new Error('expected json');
    expect(root.rows[0]).toMatchObject({ path: '$', status: 'changed' });
  });

  it('quotes awkward keys so paths stay unambiguous', () => {
    const d = diffBody(json({ 'a.b': 1 }), json({ 'a.b': 2 }));
    if (d.kind !== 'json') throw new Error('expected json');
    expect(d.rows[0]?.path).toBe('["a.b"]');
  });

  it('diffs plain text line by line', () => {
    const d = diffBody(text('one\ntwo\nthree'), text('one\n2\nthree\nfour'));
    expect(d.kind).toBe('text');
    if (d.kind !== 'text') return;
    expect(d.lines.map((l) => [l.type, l.text])).toEqual([
      ['same', 'one'],
      ['del', 'two'],
      ['add', '2'],
      ['same', 'three'],
      ['add', 'four'],
    ]);
  });

  it('falls back to a text diff when only one side is JSON', () => {
    const d = diffBody(json({ a: 1 }), text('plain'));
    expect(d.kind).toBe('text');
  });

  it('still produces a usable diff for large text instead of freezing', () => {
    const a = Array.from({ length: 5000 }, (_, i) => `line ${i}`).join('\n');
    const b = Array.from({ length: 5000 }, (_, i) => `row ${i}`).join('\n');
    const started = Date.now();
    const d = diffBody(text(a), text(b));
    expect(Date.now() - started).toBeLessThan(1500);
    expect(d.kind).toBe('text');
    if (d.kind !== 'text') return;
    expect(d.lines.some((l) => l.type === 'del')).toBe(true);
    expect(d.lines.some((l) => l.type === 'add')).toBe(true);
  });

  it('compares binary bodies by size and content without printing them', () => {
    const bin = (raw: string, sizeBytes: number) =>
      body({ raw, encoding: 'base64', parsed: null, isJson: false, sizeBytes });
    expect(diffBody(bin('AAEC', 3), bin('AAED', 3))).toEqual({
      kind: 'binary',
      sizeA: 3,
      sizeB: 3,
    });
    expect(diffBody(bin('AAEC', 3), bin('AAEC', 3))).toEqual({ kind: 'identical' });
  });

  it('diffs multipart bodies part by part', () => {
    const part = (name: string, textValue: string | null, extra = {}) => ({
      name,
      filename: null,
      contentType: null,
      sizeBytes: textValue?.length ?? 4,
      headers: {},
      text: textValue,
      textTruncated: false,
      ...extra,
    });
    const mp = (parts: ReturnType<typeof part>[]) =>
      body({
        raw: JSON.stringify(parts),
        parsed: null,
        isJson: false,
        multipart: { parts, truncated: false },
      });
    const d = diffBody(
      mp([part('title', 'hello'), part('file', null, { filename: 'a.png' }), part('old', 'x')]),
      mp([part('title', 'bye'), part('file', null, { filename: 'b.png' }), part('new', 'y')]),
    );
    expect(d.kind).toBe('multipart');
    if (d.kind !== 'multipart') return;
    const rows = Object.fromEntries(d.rows.map((r) => [r.key, r]));
    expect(rows.title).toMatchObject({ status: 'changed', a: 'hello', b: 'bye' });
    expect(rows.file?.status).toBe('changed');
    expect(rows.old?.status).toBe('removed');
    expect(rows.new?.status).toBe('added');
  });

  it('keeps repeated part names apart by order', () => {
    const part = (t: string) => ({
      name: 'tag',
      filename: null,
      contentType: null,
      sizeBytes: t.length,
      headers: {},
      text: t,
      textTruncated: false,
    });
    const mp = (...t: string[]) =>
      body({
        raw: t.join(','),
        parsed: null,
        isJson: false,
        multipart: { parts: t.map(part), truncated: false },
      });
    const d = diffBody(mp('a', 'b'), mp('a', 'c'));
    if (d.kind !== 'multipart') throw new Error('expected multipart');
    expect(d.rows.map((r) => [r.key, r.status])).toEqual([
      ['tag', 'same'],
      ['tag #2', 'changed'],
    ]);
  });
});

describe('describeGap', () => {
  const at = (s: string) => `2026-12-24T18:${s}.000Z`;
  it('says how much later or earlier the second request arrived', () => {
    expect(describeGap(at('00:00'), at('00:05'))).toBe('B arrived 5 s after A');
    expect(describeGap(at('00:00'), at('02:03'))).toBe('B arrived 2 min 3 s after A');
    expect(describeGap(at('10:00'), at('00:00'))).toBe('B arrived 10 min before A');
    expect(describeGap('2026-12-24T18:00:00.000Z', '2026-12-24T21:30:00.000Z')).toBe(
      'B arrived 3 h 30 min after A',
    );
    expect(describeGap('2026-12-24T18:00:00.000Z', '2026-12-26T20:00:00.000Z')).toBe(
      'B arrived 2 d 2 h after A',
    );
  });
  it('handles requests that arrived together', () => {
    expect(describeGap(at('00:00'), at('00:00'))).toBe('Both arrived at the same time');
    expect(describeGap('2026-12-24T18:00:00.000Z', '2026-12-24T18:00:00.400Z')).toBe(
      'B arrived less than a second after A',
    );
  });
});

describe('collapseUnchanged', () => {
  const lines = (spec: string) =>
    spec.split('').map((c, i) => ({
      type: c === '=' ? ('same' as const) : c === '+' ? ('add' as const) : ('del' as const),
      text: `l${i}`,
    }));

  it('keeps a few lines of context around changes and folds the rest', () => {
    const out = collapseUnchanged(lines('==========+=========='), 2);
    expect(out.map((l) => ('skipped' in l ? `…${l.skipped}` : l.text))).toEqual([
      '…8',
      'l8',
      'l9',
      'l10',
      'l11',
      'l12',
      '…8',
    ]);
  });

  it('does not fold when there is nothing worth folding', () => {
    expect(collapseUnchanged(lines('=+='), 2)).toHaveLength(3);
    expect(collapseUnchanged(lines('===='), 2)).toEqual([{ skipped: 4 }]);
  });

  it('merges neighbouring changes into one block', () => {
    const out = collapseUnchanged(lines('=+==+='), 1);
    expect(out.some((l) => 'skipped' in l)).toBe(false);
  });
});
