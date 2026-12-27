'use client';

import { REDACTED_VALUE, type CapturedRequestDetail } from '@requestbin/shared';
import { AlertTriangle, ArrowLeftRight, Eye, EyeOff, Lock, X } from 'lucide-react';
import { useMemo, useState, type ReactNode } from 'react';
import {
  collapseUnchanged,
  describeGap,
  diffBody,
  diffEntries,
  diffSummary,
  type DiffStatus,
  type EntryDiff,
} from '@/lib/compare';
import { Button, MethodBadge, Skeleton } from '../ui';
import { Section } from './request-detail';
import { useRequestDetail } from './use-request-detail';

const removedTint = 'bg-danger-soft';
const addedTint = 'bg-success/15';

const subPath = (d: CapturedRequestDetail) => d.path.replace(/^\/b\/[^/]+/, '') || '/';

function ValueCell({ values, tint }: { values: string[] | null; tint: string }) {
  if (values === null) return <span className="text-fg-subtle">—</span>;
  return (
    <div className={`rounded px-1.5 ${tint}`}>
      {values.map((value, i) =>
        value === REDACTED_VALUE ? (
          <span
            key={i}
            className="inline-flex items-center gap-1 text-[11px] text-fg-muted"
            title="Sensitive value hidden"
          >
            <Lock className="size-3" aria-hidden /> hidden
          </span>
        ) : (
          <div key={i} className="break-all">
            {value === '' ? <span className="text-fg-subtle">(empty)</span> : value}
          </div>
        ),
      )}
    </div>
  );
}

const STATUS_LABEL: Record<DiffStatus, string> = {
  same: 'same',
  changed: 'changed',
  added: 'only in B',
  removed: 'only in A',
  hidden: 'not comparable',
};

function StatusTag({ status }: { status: DiffStatus }) {
  const tone =
    status === 'changed'
      ? 'bg-warn-soft text-warn'
      : status === 'added'
        ? 'bg-success/15 text-success'
        : status === 'removed'
          ? 'bg-danger-soft text-danger'
          : 'bg-surface-3 text-fg-muted';
  return (
    <span className={`rounded-full px-1.5 py-px text-[10px] font-medium whitespace-nowrap ${tone}`}>
      {STATUS_LABEL[status]}
    </span>
  );
}

function DiffTable({ head, children }: { head: [string, string, string]; children: ReactNode }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full table-fixed border-separate border-spacing-y-1 font-mono text-[12.5px]">
        <thead>
          <tr className="text-left font-sans text-[11px] font-medium tracking-wide text-fg-subtle uppercase">
            <th className="w-1/4 pr-2 font-medium">{head[0]}</th>
            <th className="w-[37.5%] pr-2 font-medium">{head[1]}</th>
            <th className="w-[37.5%] font-medium">{head[2]}</th>
          </tr>
        </thead>
        <tbody>{children}</tbody>
      </table>
    </div>
  );
}

function EntryRows({ rows, hideSame }: { rows: EntryDiff[]; hideSame: boolean }) {
  const shown = hideSame ? rows.filter((r) => r.status !== 'same') : rows;
  if (rows.length === 0) return <p className="text-[13px] text-fg-muted">None on either side.</p>;
  if (shown.length === 0) {
    return <p className="text-[13px] text-fg-muted">No differences.</p>;
  }
  return (
    <DiffTable head={['Name', 'A', 'B']}>
      {shown.map((row) => (
        <tr key={row.name} className="align-top">
          <td className="pr-2 break-all text-fg-muted">
            {row.name} <StatusTag status={row.status} />
          </td>
          <td className="pr-2">
            <ValueCell
              values={row.a}
              tint={row.status === 'changed' || row.status === 'removed' ? removedTint : ''}
            />
          </td>
          <td>
            <ValueCell
              values={row.b}
              tint={row.status === 'changed' || row.status === 'added' ? addedTint : ''}
            />
          </td>
        </tr>
      ))}
    </DiffTable>
  );
}

const countChanges = (rows: { status: DiffStatus }[]) =>
  rows.filter((r) => r.status !== 'same').length;

function BodyDiffView({
  a,
  b,
  hideSame,
}: {
  a: CapturedRequestDetail;
  b: CapturedRequestDetail;
  hideSame: boolean;
}) {
  const diff = useMemo(() => diffBody(a.body, b.body), [a.body, b.body]);

  if (diff.kind === 'identical') {
    return <p className="text-[13px] text-fg-muted">The bodies are identical.</p>;
  }
  if (diff.kind === 'binary') {
    return (
      <p className="text-[13px] text-fg-muted">
        The binary bodies differ ({diff.sizeA} B in A, {diff.sizeB} B in B). Binary content is not
        shown.
      </p>
    );
  }
  if (diff.kind === 'json') {
    const rows = hideSame ? diff.rows.filter((r) => r.status !== 'same') : diff.rows;
    return (
      <DiffTable head={['Path', 'A', 'B']}>
        {rows.map((row) => (
          <tr key={row.path} className="align-top">
            <td className="pr-2 break-all text-fg-muted">
              {row.path} <StatusTag status={row.status} />
            </td>
            <td className="pr-2">
              <ValueCell
                values={row.a === null ? null : [row.a]}
                tint={row.status === 'changed' || row.status === 'removed' ? removedTint : ''}
              />
            </td>
            <td>
              <ValueCell
                values={row.b === null ? null : [row.b]}
                tint={row.status === 'changed' || row.status === 'added' ? addedTint : ''}
              />
            </td>
          </tr>
        ))}
      </DiffTable>
    );
  }
  if (diff.kind === 'multipart') {
    const rows = hideSame ? diff.rows.filter((r) => r.status !== 'same') : diff.rows;
    return (
      <DiffTable head={['Part', 'A', 'B']}>
        {rows.map((row) => (
          <tr key={row.key} className="align-top">
            <td className="pr-2 break-all text-fg-muted">
              {row.key} <StatusTag status={row.status} />
            </td>
            <td className="pr-2">
              <ValueCell
                values={row.a === null ? null : [row.a]}
                tint={row.status === 'changed' || row.status === 'removed' ? removedTint : ''}
              />
            </td>
            <td>
              <ValueCell
                values={row.b === null ? null : [row.b]}
                tint={row.status === 'changed' || row.status === 'added' ? addedTint : ''}
              />
            </td>
          </tr>
        ))}
      </DiffTable>
    );
  }

  const lines = hideSame ? collapseUnchanged(diff.lines) : diff.lines;
  return (
    <pre
      aria-label="Body diff"
      className="overflow-x-auto rounded-lg bg-code-bg p-3 font-mono text-[12.5px] leading-relaxed text-code-fg"
    >
      {lines.map((line, i) =>
        'skipped' in line ? (
          <div key={i} className="text-fg-subtle select-none">
            … {line.skipped} unchanged {line.skipped === 1 ? 'line' : 'lines'}
          </div>
        ) : (
          <div
            key={i}
            className={`whitespace-pre-wrap break-all ${
              line.type === 'add' ? addedTint : line.type === 'del' ? removedTint : ''
            }`}
          >
            <span className="mr-2 inline-block w-3 text-fg-subtle select-none" aria-hidden>
              {line.type === 'add' ? '+' : line.type === 'del' ? '−' : ' '}
            </span>
            {line.text}
          </div>
        ),
      )}
    </pre>
  );
}

function Side({ label, detail }: { label: string; detail: CapturedRequestDetail }) {
  return (
    <div className="flex min-w-0 items-center gap-2">
      <span className="grid size-5 shrink-0 place-items-center rounded bg-accent-soft text-[11px] font-semibold text-accent">
        {label}
      </span>
      <MethodBadge method={detail.method} />
      <span className="min-w-0 truncate font-mono text-[12.5px]" title={detail.path}>
        {subPath(detail)}
      </span>
    </div>
  );
}

export function CompareView({
  binId,
  token,
  aId,
  bId,
  onSwap,
  onClose,
}: {
  binId: string;
  token: string | null;
  aId: string;
  bId: string;
  onSwap: () => void;
  onClose: () => void;
}) {
  const [reveal, setReveal] = useState(false);
  const [hideSame, setHideSame] = useState(true);
  const [retry, setRetry] = useState(0);
  const a = useRequestDetail(binId, token, aId, reveal, retry);
  const b = useRequestDetail(binId, token, bId, reveal, retry);

  const toolbar = (
    <div className="flex flex-wrap items-center gap-2">
      <h2 className="mr-auto text-sm font-semibold">Comparing two requests</h2>
      <label className="inline-flex cursor-pointer items-center gap-1.5 text-xs text-fg-muted">
        <input
          type="checkbox"
          checked={hideSame}
          onChange={(e) => setHideSame(e.target.checked)}
          className="accent-[var(--accent)]"
        />
        Hide unchanged
      </label>
      <Button size="sm" onClick={onSwap}>
        <ArrowLeftRight className="size-3.5" aria-hidden /> Swap
      </Button>
      <Button size="sm" onClick={onClose}>
        <X className="size-3.5" aria-hidden /> Close
      </Button>
    </div>
  );

  if (a.status === 'error' || b.status === 'error') {
    const message = a.status === 'error' ? a.message : b.status === 'error' ? b.message : '';
    return (
      <div className="space-y-4">
        {toolbar}
        <div
          role="alert"
          className="rounded-xl border border-line bg-surface p-6 text-center shadow-card"
        >
          <p className="text-sm text-fg-muted">{message}</p>
          <Button className="mt-3" onClick={() => setRetry((n) => n + 1)}>
            Try again
          </Button>
        </div>
      </div>
    );
  }
  if (a.status !== 'ready' || b.status !== 'ready') {
    return (
      <div className="space-y-4" aria-busy="true" aria-label="Loading comparison">
        {toolbar}
        <Skeleton className="h-32" />
        <Skeleton className="h-48" />
      </div>
    );
  }
  return (
    <Loaded
      a={a.detail}
      b={b.detail}
      toolbar={toolbar}
      reveal={reveal}
      onToggleReveal={() => setReveal((v) => !v)}
      hideSame={hideSame}
    />
  );
}

function Loaded({
  a,
  b,
  toolbar,
  reveal,
  onToggleReveal,
  hideSame,
}: {
  a: CapturedRequestDetail;
  b: CapturedRequestDetail;
  toolbar: ReactNode;
  reveal: boolean;
  onToggleReveal: () => void;
  hideSame: boolean;
}) {
  const summary = useMemo(() => diffSummary(a, b), [a, b]);
  const query = useMemo(() => diffEntries(a.query, b.query), [a.query, b.query]);
  const headers = useMemo(() => diffEntries(a.headers, b.headers, true), [a.headers, b.headers]);
  const hiddenHeaders = headers.some((h) => h.status === 'hidden');

  return (
    <div className="space-y-4">
      {toolbar}

      <section className="rounded-xl border border-line bg-surface p-4 shadow-card">
        <div className="grid gap-2 sm:grid-cols-2">
          <Side label="A" detail={a} />
          <Side label="B" detail={b} />
        </div>
        <p className="mt-3 text-xs text-fg-muted">{describeGap(a.receivedAt, b.receivedAt)}</p>
        <DiffTable head={['Field', 'A', 'B']}>
          {summary.map((row) => (
            <tr key={row.label} className="align-top">
              <td className="pr-2 font-sans text-fg-muted">{row.label}</td>
              <td className="pr-2">
                <div className={`rounded px-1.5 break-all ${row.changed ? removedTint : ''}`}>
                  {row.a}
                </div>
              </td>
              <td>
                <div className={`rounded px-1.5 break-all ${row.changed ? addedTint : ''}`}>
                  {row.b}
                </div>
              </td>
            </tr>
          ))}
        </DiffTable>
      </section>

      <Section title="Query parameters" count={countChanges(query)}>
        <EntryRows rows={query} hideSame={hideSame} />
      </Section>

      <Section
        title="Headers"
        count={countChanges(headers)}
        actions={
          (hiddenHeaders || reveal) && (
            <Button size="sm" variant="ghost" onClick={onToggleReveal}>
              {reveal ? (
                <EyeOff className="size-3.5" aria-hidden />
              ) : (
                <Eye className="size-3.5" aria-hidden />
              )}
              {reveal ? 'Hide sensitive' : 'Reveal sensitive'}
            </Button>
          )
        }
      >
        {reveal && (
          <p className="mb-3 flex items-center gap-2 rounded-md bg-warn-soft px-3 py-2 text-xs text-warn">
            <AlertTriangle className="size-3.5 shrink-0" aria-hidden />
            Sensitive header values are visible. Avoid sharing your screen.
          </p>
        )}
        {hiddenHeaders && !reveal && (
          <p className="mb-3 text-xs text-fg-muted">
            Some values are hidden, so they cannot be compared. Reveal them to see whether they
            differ.
          </p>
        )}
        <EntryRows rows={headers} hideSame={hideSame} />
      </Section>

      <Section title="Body">
        <BodyDiffView a={a} b={b} hideSame={hideSame} />
      </Section>
    </div>
  );
}
