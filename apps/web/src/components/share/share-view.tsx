'use client';

import type { CapturedRequestDetail, RequestSummary } from '@requestbin/shared';
import { useCallback, useEffect, useState } from 'react';
import { ApiError, shares as sharesApi, type SharedBin } from '@/lib/api';
import { formatBytes, formatTime, groupByDay } from '@/lib/format';
import { tokenFromHash } from '@/lib/storage';
import { Button, Logo, MethodBadge, Skeleton, ThemeToggle } from '@/components/ui';
import { BodyView } from '@/components/dashboard/body-view';

type State =
  { kind: 'loading' } | { kind: 'invalid' } | { kind: 'ready'; token: string; shared: SharedBin };

/**
 * What someone with a share link sees: the bin, read-only, with credentials masked by the
 * server. There is no editing, no replay, no stream — and the same page shows for a link
 * that never existed, was revoked or expired.
 */
export function ShareView() {
  const [state, setState] = useState<State>({ kind: 'loading' });

  useEffect(() => {
    const token = tokenFromHash(window.location.hash, ['rbsh_']);
    if (!token) {
      setState({ kind: 'invalid' });
      return;
    }
    window.history.replaceState(null, '', window.location.pathname);
    sharesApi
      .read(token)
      .then((shared) => setState({ kind: 'ready', token, shared }))
      .catch(() => setState({ kind: 'invalid' }));
  }, []);

  if (state.kind === 'loading') {
    return (
      <Shell>
        <p className="text-sm text-fg-muted">Opening the shared bin…</p>
      </Shell>
    );
  }
  if (state.kind === 'invalid') {
    return (
      <Shell>
        <div className="rounded-xl border border-line bg-surface p-8 text-center shadow-card">
          <h1 className="text-lg font-semibold">This link does not work</h1>
          <p className="mt-2 text-sm text-fg-muted">
            It may have expired, been revoked, or never existed. Ask for a fresh one.
          </p>
        </div>
      </Shell>
    );
  }
  return <SharedReader token={state.token} shared={state.shared} />;
}

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex min-h-full flex-col">
      <header className="flex h-12 items-center justify-between border-b border-line bg-surface px-4 sm:px-6">
        <Logo />
        <ThemeToggle />
      </header>
      <main className="mx-auto w-full max-w-5xl flex-1 px-4 py-6">{children}</main>
    </div>
  );
}

function SharedReader({ token, shared }: { token: string; shared: SharedBin }) {
  const [items, setItems] = useState<RequestSummary[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);

  useEffect(() => {
    sharesApi
      .requests(token)
      .then((page) => {
        setItems(page.items);
        setNextCursor(page.nextCursor);
        setLoading(false);
      })
      .catch(() => setLoading(false));
  }, [token]);

  const loadMore = useCallback(async () => {
    if (!nextCursor) return;
    setLoadingMore(true);
    try {
      const page = await sharesApi.requests(token, nextCursor);
      setItems((prev) => [...prev, ...page.items]);
      setNextCursor(page.nextCursor);
    } finally {
      setLoadingMore(false);
    }
  }, [token, nextCursor]);

  const groups = groupByDay(items);

  return (
    <Shell>
      <div className="mb-4 flex flex-wrap items-baseline justify-between gap-2">
        <div>
          <h1 className="text-lg font-semibold">{shared.bin.name ?? 'Untitled bin'}</h1>
          <p className="text-xs text-fg-muted">
            Shared read-only · credentials are masked · link expires{' '}
            {new Date(shared.share.expiresAt).toLocaleDateString()}
          </p>
        </div>
        <p className="text-xs text-fg-subtle">
          {shared.bin.requestCount} request{shared.bin.requestCount === 1 ? '' : 's'}
        </p>
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[20rem_1fr]">
        <section aria-label="Shared requests" className="min-w-0">
          {loading ? (
            <div className="space-y-2">
              <Skeleton className="h-12" />
              <Skeleton className="h-12" />
              <Skeleton className="h-12" />
            </div>
          ) : items.length === 0 ? (
            <p className="rounded-lg border border-line bg-surface p-4 text-sm text-fg-muted">
              No requests captured yet.
            </p>
          ) : (
            <div className="flex flex-col gap-3">
              {groups.map(({ label: day, items: dayItems }) => (
                <div key={day}>
                  <p className="mb-1 text-xs font-medium text-fg-subtle">{day}</p>
                  <ul className="divide-y divide-line overflow-hidden rounded-lg border border-line bg-surface">
                    {dayItems.map((r) => (
                      <li key={r.id}>
                        <button
                          onClick={() => setSelectedId(r.id)}
                          aria-current={selectedId === r.id}
                          className={`flex w-full items-center justify-between gap-2 px-3 py-2.5 text-left hover:bg-surface-2 ${
                            selectedId === r.id ? 'bg-accent-soft' : ''
                          }`}
                        >
                          <span className="min-w-0">
                            <span className="block truncate font-mono text-xs">{r.path}</span>
                            <span className="block text-[11px] text-fg-subtle">
                              {formatTime(r.receivedAt)} · {formatBytes(r.sizeBytes)}
                            </span>
                          </span>
                          <MethodBadge method={r.method} />
                        </button>
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
              {nextCursor && (
                <Button onClick={loadMore} loading={loadingMore} className="self-start">
                  Load older
                </Button>
              )}
            </div>
          )}
        </section>

        <section aria-label="Request detail" className="min-w-0">
          {selectedId ? (
            <SharedDetail token={token} requestId={selectedId} />
          ) : (
            <p className="rounded-lg border border-dashed border-line-strong p-8 text-center text-sm text-fg-subtle">
              Pick a request to inspect it.
            </p>
          )}
        </section>
      </div>
    </Shell>
  );
}

function SharedDetail({ token, requestId }: { token: string; requestId: string }) {
  const [detail, setDetail] = useState<CapturedRequestDetail | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setDetail(null);
    setError(null);
    sharesApi
      .request(token, requestId)
      .then((d) => !cancelled && setDetail(d))
      .catch((err) => {
        if (cancelled) return;
        setError(
          err instanceof ApiError && err.status === 404
            ? 'This request is no longer available.'
            : 'Could not load the request.',
        );
      });
    return () => {
      cancelled = true;
    };
  }, [token, requestId]);

  if (error) {
    return (
      <p
        role="alert"
        className="rounded-lg border border-line bg-surface p-4 text-sm text-fg-muted"
      >
        {error}
      </p>
    );
  }
  if (!detail) {
    return (
      <div className="space-y-3" aria-busy="true" aria-label="Loading request">
        <Skeleton className="h-24" />
        <Skeleton className="h-40" />
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="rounded-lg border border-line bg-surface p-3">
        <div className="flex items-center gap-2">
          <MethodBadge method={detail.method} size="lg" />
          <span className="min-w-0 flex-1 truncate font-mono text-sm">{detail.path}</span>
        </div>
        <p className="mt-1 text-xs text-fg-subtle">
          {new Date(detail.receivedAt).toLocaleString()} · {formatBytes(detail.body.sizeBytes)} ·
          from {detail.source.ip ?? 'unknown'}
        </p>
      </div>
      <div className="rounded-lg border border-line bg-surface p-3">
        <h2 className="mb-2 text-xs font-semibold tracking-wide text-fg-muted uppercase">
          Headers
        </h2>
        <dl className="space-y-1 font-mono text-xs">
          {Object.entries(detail.headers).map(([name, value]) => (
            <div key={name} className="flex gap-2">
              <dt className="shrink-0 text-fg-muted">{name}:</dt>
              <dd className="min-w-0 break-all">{value}</dd>
            </div>
          ))}
        </dl>
      </div>
      <div className="rounded-lg border border-line bg-surface p-3">
        <h2 className="mb-2 text-xs font-semibold tracking-wide text-fg-muted uppercase">Body</h2>
        <BodyView body={detail.body} contentType={detail.contentType} />
      </div>
    </div>
  );
}
