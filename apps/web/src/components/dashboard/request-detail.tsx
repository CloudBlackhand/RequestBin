'use client';

import { REDACTED_VALUE, type CapturedRequestDetail } from '@requestbin/shared';
import {
  AlertTriangle,
  Download,
  Eye,
  EyeOff,
  GitCompareArrows,
  Lock,
  Repeat2,
} from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { requestToCurl } from '@/lib/curl';
import { exportRequest } from '@/lib/download';
import { formatBytes, formatDateTime, formatRelative } from '@/lib/format';
import { Button, CopyButton, MethodBadge, Skeleton } from '../ui';
import { BodyView } from './body-view';
import type { DetailState } from './use-request-detail';

export function Section({
  title,
  count,
  actions,
  children,
}: {
  title: string;
  count?: number;
  actions?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="rounded-xl border border-line bg-surface shadow-card">
      <header className="flex min-h-11 items-center justify-between gap-2 border-b border-line px-4 py-2">
        <h3 className="flex items-center gap-2 text-[13px] font-semibold">
          {title}
          {count !== undefined && (
            <span className="rounded-full bg-surface-3 px-1.5 text-[11px] font-medium text-fg-muted">
              {count}
            </span>
          )}
        </h3>
        <div className="flex items-center gap-1.5">{actions}</div>
      </header>
      <div className="p-4">{children}</div>
    </section>
  );
}

function KeyValueRows({ entries }: { entries: [string, string[]][] }) {
  return (
    <dl className="grid grid-cols-1 gap-x-6 gap-y-1 font-mono text-[12.5px] sm:grid-cols-[minmax(8rem,16rem)_1fr]">
      {entries.map(([name, values]) => (
        <div key={name} className="contents">
          <dt className="mt-1.5 break-all text-fg-muted sm:mt-0">{name}</dt>
          <dd className="break-all">
            {values.map((value, i) =>
              value === REDACTED_VALUE ? (
                <span
                  key={i}
                  className="inline-flex items-center gap-1 rounded bg-surface-3 px-1.5 text-[11px] text-fg-muted"
                  title="Sensitive value hidden"
                >
                  <Lock className="size-3" aria-hidden /> hidden
                </span>
              ) : (
                <div key={i}>
                  {value === '' ? <span className="text-fg-subtle">(empty)</span> : value}
                </div>
              ),
            )}
          </dd>
        </div>
      ))}
    </dl>
  );
}

const asText = (entries: [string, string[]][]) =>
  entries.flatMap(([k, vs]) => vs.map((v) => `${k}: ${v}`)).join('\n');

function Meta({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-[11px] font-medium tracking-wide text-fg-subtle uppercase">{label}</dt>
      <dd className="text-[13px] break-words">{children}</dd>
    </div>
  );
}

function DetailBody({
  detail,
  captureUrl,
  reveal,
  onToggleReveal,
  onCompare,
  onReplay,
}: {
  detail: CapturedRequestDetail;
  captureUrl: string;
  reveal: boolean;
  onToggleReveal: () => void;
  onCompare?: () => void;
  onReplay?: () => void;
}) {
  const [now] = useState(() => Date.now());
  const queryEntries = Object.entries(detail.query);
  const headerEntries = Object.entries(detail.headers).sort(([a], [b]) => a.localeCompare(b));
  const hasRedacted = Object.values(detail.headers).some((v) => v.includes(REDACTED_VALUE));
  const canToggle = hasRedacted || reveal;

  return (
    <div className="space-y-4">
      <section className="rounded-xl border border-line bg-surface p-4 shadow-card">
        <div className="flex flex-wrap items-start gap-x-3 gap-y-2">
          <MethodBadge method={detail.method} size="lg" />
          <p className="min-w-0 flex-1 font-mono text-[13px] leading-6 font-medium break-all">
            {detail.path}
          </p>
          <CopyButton text={() => requestToCurl(detail, captureUrl)} label="Copy as cURL" />
          {onReplay && (
            <Button size="sm" onClick={onReplay} title="Edit this request and copy it as cURL">
              <Repeat2 className="size-3.5" aria-hidden /> Replay
            </Button>
          )}
          {onCompare && (
            <Button size="sm" onClick={onCompare}>
              <GitCompareArrows className="size-3.5" aria-hidden /> Compare
            </Button>
          )}
          <Button
            size="sm"
            onClick={() => exportRequest(detail, captureUrl, 'json')}
            title="Download this request as JSON"
          >
            <Download className="size-3.5" aria-hidden /> JSON
          </Button>
          <Button
            size="sm"
            onClick={() => exportRequest(detail, captureUrl, 'har')}
            title="Download this request as HAR (opens in browser devtools)"
          >
            <Download className="size-3.5" aria-hidden /> HAR
          </Button>
          <CopyButton text={detail.path} label="Copy path" iconOnly variant="ghost" />
        </div>
        <dl className="mt-4 grid grid-cols-2 gap-x-6 gap-y-3 sm:grid-cols-3">
          <Meta label="Received">
            <span title={detail.receivedAt}>{formatDateTime(detail.receivedAt)}</span>
            <span className="ml-1.5 text-xs text-fg-subtle">
              {formatRelative(detail.receivedAt, now)}
            </span>
          </Meta>
          <Meta label="Size">{formatBytes(detail.body.sizeBytes)}</Meta>
          <Meta label="Content type">
            {detail.contentType ?? <span className="text-fg-subtle">none</span>}
          </Meta>
          <Meta label="Source">
            {detail.source.ip ?? <span className="text-fg-subtle">unknown</span>}
          </Meta>
          <Meta label="User agent">
            {detail.userAgent ?? <span className="text-fg-subtle">none</span>}
          </Meta>
          <Meta label="UTC">
            <span className="font-mono text-xs">{detail.receivedAt}</span>
          </Meta>
        </dl>
        <p className="mt-3 truncate font-mono text-[11px] text-fg-subtle" title={detail.id}>
          {detail.id}
        </p>
      </section>

      {queryEntries.length > 0 && (
        <Section
          title="Query parameters"
          count={queryEntries.length}
          actions={<CopyButton text={asText(queryEntries)} label="Copy" />}
        >
          <KeyValueRows entries={queryEntries} />
        </Section>
      )}

      <Section
        title="Headers"
        count={headerEntries.length}
        actions={
          <>
            {canToggle && (
              <Button size="sm" variant="ghost" onClick={onToggleReveal}>
                {reveal ? (
                  <EyeOff className="size-3.5" aria-hidden />
                ) : (
                  <Eye className="size-3.5" aria-hidden />
                )}
                {reveal ? 'Hide sensitive' : 'Reveal sensitive'}
              </Button>
            )}
            <CopyButton text={asText(headerEntries)} label="Copy" />
          </>
        }
      >
        {reveal && (
          <p className="mb-3 flex items-center gap-2 rounded-md bg-warn-soft px-3 py-2 text-xs text-warn">
            <AlertTriangle className="size-3.5 shrink-0" aria-hidden />
            Sensitive header values are visible. Avoid sharing your screen.
          </p>
        )}
        {headerEntries.length ? (
          <KeyValueRows entries={headerEntries} />
        ) : (
          <p className="text-[13px] text-fg-muted">No headers.</p>
        )}
      </Section>

      <Section title="Body">
        <BodyView key={detail.id} body={detail.body} contentType={detail.contentType} />
      </Section>
    </div>
  );
}

export function RequestDetail({
  state,
  captureUrl,
  reveal,
  onToggleReveal,
  onRetry,
  onCompare,
  onReplay,
}: {
  state: DetailState;
  captureUrl: string;
  reveal: boolean;
  onToggleReveal: () => void;
  onRetry: () => void;
  onCompare?: () => void;
  onReplay?: () => void;
}) {
  if (state.status === 'loading' || state.status === 'idle') {
    return (
      <div className="space-y-4" aria-busy="true" aria-label="Loading request">
        <Skeleton className="h-32" />
        <Skeleton className="h-48" />
        <Skeleton className="h-40" />
      </div>
    );
  }
  if (state.status === 'error') {
    return (
      <div
        role="alert"
        className="rounded-xl border border-line bg-surface p-6 text-center shadow-card"
      >
        <p className="text-sm text-fg-muted">{state.message}</p>
        <Button className="mt-3" onClick={onRetry}>
          Try again
        </Button>
      </div>
    );
  }
  return (
    <DetailBody
      detail={state.detail}
      captureUrl={captureUrl}
      reveal={reveal}
      onToggleReveal={onToggleReveal}
      onCompare={onCompare}
      onReplay={onReplay}
    />
  );
}
