import {
  REDACTED_VALUE,
  type CapturedRequestBody,
  type CapturedRequestDetail,
} from '@requestbin/shared';
import { formatBytes } from './format';

/** `hidden` means a value was redacted, so nothing can be said about whether it differs. */
export type DiffStatus = 'same' | 'changed' | 'added' | 'removed' | 'hidden';

export interface EntryDiff {
  name: string;
  status: DiffStatus;
  a: string[] | null;
  b: string[] | null;
}

const sameValues = (a: string[], b: string[]) =>
  a.length === b.length && a.every((v, i) => v === b[i]);
const hasRedacted = (values: string[] | null) => values?.includes(REDACTED_VALUE) ?? false;

function normalise(map: Record<string, string[]>, ignoreCase: boolean): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const [name, values] of Object.entries(map)) {
    const key = ignoreCase ? name.toLowerCase() : name;
    out.set(key, [...(out.get(key) ?? []), ...values]);
  }
  return out;
}

/** Compares two name -> values maps (query parameters or headers). */
export function diffEntries(
  a: Record<string, string[]>,
  b: Record<string, string[]>,
  ignoreCase = false,
): EntryDiff[] {
  const left = normalise(a, ignoreCase);
  const right = normalise(b, ignoreCase);
  const names = [...new Set([...left.keys(), ...right.keys()])].sort((x, y) => x.localeCompare(y));
  return names.map((name) => {
    const av = left.get(name) ?? null;
    const bv = right.get(name) ?? null;
    let status: DiffStatus;
    if (!av) status = 'added';
    else if (!bv) status = 'removed';
    else if (hasRedacted(av) || hasRedacted(bv)) status = 'hidden';
    else status = sameValues(av, bv) ? 'same' : 'changed';
    return { name, status, a: av, b: bv };
  });
}

export interface SummaryRow {
  label: string;
  a: string;
  b: string;
  changed: boolean;
}

const dash = '—';

export function diffSummary(a: CapturedRequestDetail, b: CapturedRequestDetail): SummaryRow[] {
  const row = (label: string, x: string | null, y: string | null): SummaryRow => {
    const left = x ?? dash;
    const right = y ?? dash;
    return { label, a: left, b: right, changed: left !== right };
  };
  return [
    row('Method', a.method, b.method),
    row('Path', a.path, b.path),
    row('Content type', a.contentType, b.contentType),
    row('Size', formatBytes(a.body.sizeBytes), formatBytes(b.body.sizeBytes)),
    row('Source', a.source.ip, b.source.ip),
    row('User agent', a.userAgent, b.userAgent),
  ].map((r, i) =>
    // Sizes that round to the same label can still differ by a few bytes.
    i === 3 && !r.changed && a.body.sizeBytes !== b.body.sizeBytes ? { ...r, changed: true } : r,
  );
}

export interface JsonDiffRow {
  path: string;
  status: Exclude<DiffStatus, 'hidden'>;
  a: string | null;
  b: string | null;
}

export interface TextDiffLine {
  type: 'same' | 'add' | 'del';
  text: string;
}

export interface MultipartDiffRow {
  key: string;
  status: Exclude<DiffStatus, 'hidden'>;
  a: string | null;
  b: string | null;
}

export type BodyDiff =
  | { kind: 'identical' }
  | { kind: 'json'; rows: JsonDiffRow[] }
  | { kind: 'text'; lines: TextDiffLine[] }
  | { kind: 'multipart'; rows: MultipartDiffRow[] }
  | { kind: 'binary'; sizeA: number; sizeB: number };

const SIMPLE_KEY = /^[A-Za-z_$][\w$]*$/;
const joinKey = (base: string, key: string) =>
  SIMPLE_KEY.test(key) ? (base ? `${base}.${key}` : key) : `${base}[${JSON.stringify(key)}]`;

/** Flattens a parsed JSON value into path -> serialised leaf, in document order. */
function flatten(value: unknown, path: string, out: Map<string, string>) {
  if (Array.isArray(value) && value.length > 0) {
    value.forEach((item, i) => flatten(item, `${path}[${i}]`, out));
  } else if (value !== null && typeof value === 'object' && Object.keys(value).length > 0) {
    for (const [key, item] of Object.entries(value)) flatten(item, joinKey(path, key), out);
  } else {
    out.set(
      path || '$',
      Array.isArray(value)
        ? '[]'
        : value !== null && typeof value === 'object'
          ? '{}'
          : JSON.stringify(value),
    );
  }
}

function diffJson(a: unknown, b: unknown): JsonDiffRow[] {
  const left = new Map<string, string>();
  const right = new Map<string, string>();
  flatten(a, '', left);
  flatten(b, '', right);
  const paths = [...new Set([...left.keys(), ...right.keys()])];
  return paths.map((path) => {
    const av = left.get(path) ?? null;
    const bv = right.get(path) ?? null;
    const status = av === null ? 'added' : bv === null ? 'removed' : av === bv ? 'same' : 'changed';
    return { path, status, a: av, b: bv };
  });
}

/** Above this many cells the middle of a text diff is shown as one removed and one added block. */
const MAX_LCS_CELLS = 2_000_000;

function diffLines(a: string[], b: string[]): TextDiffLine[] {
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let endA = a.length;
  let endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA--;
    endB--;
  }
  const head = a.slice(0, start).map((text): TextDiffLine => ({ type: 'same', text }));
  const tail = a.slice(endA).map((text): TextDiffLine => ({ type: 'same', text }));
  const midA = a.slice(start, endA);
  const midB = b.slice(start, endB);

  const middle: TextDiffLine[] = [];
  if (midA.length * midB.length > MAX_LCS_CELLS) {
    for (const text of midA) middle.push({ type: 'del', text });
    for (const text of midB) middle.push({ type: 'add', text });
  } else {
    const n = midA.length;
    const m = midB.length;
    const lcs = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
    for (let i = n - 1; i >= 0; i--) {
      for (let j = m - 1; j >= 0; j--) {
        lcs[i]![j] =
          midA[i] === midB[j]
            ? lcs[i + 1]![j + 1]! + 1
            : Math.max(lcs[i + 1]![j]!, lcs[i]![j + 1]!);
      }
    }
    let i = 0;
    let j = 0;
    while (i < n && j < m) {
      if (midA[i] === midB[j]) {
        middle.push({ type: 'same', text: midA[i]! });
        i++;
        j++;
      } else if (lcs[i + 1]![j]! >= lcs[i]![j + 1]!) {
        middle.push({ type: 'del', text: midA[i++]! });
      } else {
        middle.push({ type: 'add', text: midB[j++]! });
      }
    }
    while (i < n) middle.push({ type: 'del', text: midA[i++]! });
    while (j < m) middle.push({ type: 'add', text: midB[j++]! });
  }
  return [...head, ...middle, ...tail];
}

type Part = NonNullable<CapturedRequestBody['multipart']>['parts'][number];

function describePart(part: Part): string {
  if (part.text !== null) return part.text;
  const meta = [
    part.filename && `file ${part.filename}`,
    part.contentType,
    formatBytes(part.sizeBytes),
  ];
  return `(binary) ${meta.filter(Boolean).join(', ')}`;
}

function keyedParts(parts: Part[]): Map<string, Part> {
  const seen = new Map<string, number>();
  const out = new Map<string, Part>();
  for (const part of parts) {
    const base = part.name ?? '(unnamed)';
    const n = (seen.get(base) ?? 0) + 1;
    seen.set(base, n);
    out.set(n === 1 ? base : `${base} #${n}`, part);
  }
  return out;
}

function diffMultipart(a: Part[], b: Part[]): MultipartDiffRow[] {
  const left = keyedParts(a);
  const right = keyedParts(b);
  return [...new Set([...left.keys(), ...right.keys()])].map((key) => {
    const x = left.get(key);
    const y = right.get(key);
    const av = x ? describePart(x) : null;
    const bv = y ? describePart(y) : null;
    const same =
      x &&
      y &&
      av === bv &&
      x.filename === y.filename &&
      x.contentType === y.contentType &&
      x.sizeBytes === y.sizeBytes;
    return { key, status: !x ? 'added' : !y ? 'removed' : same ? 'same' : 'changed', a: av, b: bv };
  });
}

export function diffBody(a: CapturedRequestBody, b: CapturedRequestBody): BodyDiff {
  if (a.raw === b.raw && a.encoding === b.encoding) return { kind: 'identical' };
  if (a.multipart && b.multipart) {
    return { kind: 'multipart', rows: diffMultipart(a.multipart.parts, b.multipart.parts) };
  }
  if (a.encoding === 'base64' || b.encoding === 'base64') {
    return { kind: 'binary', sizeA: a.sizeBytes, sizeB: b.sizeBytes };
  }
  if (a.isJson && b.isJson) return { kind: 'json', rows: diffJson(a.parsed, b.parsed) };
  return { kind: 'text', lines: diffLines(a.raw.split('\n'), b.raw.split('\n')) };
}

/** "B arrived 2 min 3 s after A", from the two receive timestamps. */
export function describeGap(aIso: string, bIso: string): string {
  const diff = Date.parse(bIso) - Date.parse(aIso);
  if (diff === 0) return 'Both arrived at the same time';
  const direction = diff > 0 ? 'after' : 'before';
  const totalSeconds = Math.floor(Math.abs(diff) / 1000);
  if (totalSeconds < 1) return `B arrived less than a second ${direction} A`;
  const days = Math.floor(totalSeconds / 86_400);
  const hours = Math.floor((totalSeconds % 86_400) / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  const parts =
    days > 0
      ? [`${days} d`, hours && `${hours} h`]
      : hours > 0
        ? [`${hours} h`, minutes && `${minutes} min`]
        : minutes > 0
          ? [`${minutes} min`, seconds && `${seconds} s`]
          : [`${seconds} s`];
  return `B arrived ${parts.filter(Boolean).join(' ')} ${direction} A`;
}

export type CollapsedLine = TextDiffLine | { skipped: number };

/** Hides long runs of unchanged lines, keeping `context` lines around every change. */
export function collapseUnchanged(lines: TextDiffLine[], context = 3): CollapsedLine[] {
  const keep = new Array<boolean>(lines.length).fill(false);
  lines.forEach((line, i) => {
    if (line.type === 'same') return;
    for (let j = Math.max(0, i - context); j <= Math.min(lines.length - 1, i + context); j++)
      keep[j] = true;
  });
  const out: CollapsedLine[] = [];
  let skipped = 0;
  lines.forEach((line, i) => {
    if (keep[i]) {
      if (skipped) out.push({ skipped });
      skipped = 0;
      out.push(line);
    } else skipped++;
  });
  if (skipped) out.push({ skipped });
  return out;
}
