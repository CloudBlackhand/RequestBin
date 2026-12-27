'use client';

import type { RequestSummary, SearchField } from '@requestbin/shared';
import { Pause, Play, Search, X } from 'lucide-react';
import { useMemo } from 'react';
import { formatBytes, formatTime, groupByDay, matchesSearch } from '@/lib/format';
import { Button, MethodBadge, Skeleton, Spinner } from '../ui';
import { MIN_SEARCH_LENGTH, type SearchState } from './use-request-search';

const HIDDEN_FIELDS: ReadonlySet<SearchField> = new Set(['method', 'path']);

export function RequestList({
  items,
  loading,
  selectedId,
  onSelect,
  paused,
  onPausedChange,
  pendingCount,
  search,
  onSearchChange,
  fresh,
  hasMore,
  loadingMore,
  onLoadMore,
  picking = false,
  onCancelPicking,
  compareLabels,
  searchResults,
}: {
  items: RequestSummary[];
  loading: boolean;
  selectedId: string | null;
  onSelect: (id: string) => void;
  paused: boolean;
  onPausedChange: (paused: boolean) => void;
  pendingCount: number;
  search: string;
  onSearchChange: (value: string) => void;
  fresh: ReadonlySet<string>;
  hasMore: boolean;
  loadingMore: boolean;
  onLoadMore: () => void;
  /** True while the user is choosing the second request of a comparison. */
  picking?: boolean;
  onCancelPicking?: () => void;
  /** The two requests being compared, so the list can mark them. */
  compareLabels?: { a: string; b: string };
  /** Server-side matches in headers and bodies, merged with the instant method/path filter. */
  searchResults?: SearchState;
}) {
  const hits = searchResults?.hits;
  const visible = useMemo(() => {
    const local = items.filter((i) => matchesSearch(i, search));
    if (!hits || hits.size === 0) return local;
    const have = new Set(local.map((i) => i.id));
    const extra = [...hits.values()].filter((h) => !have.has(h.id));
    return extra.length === 0 ? local : [...local, ...extra].sort((a, b) => (a.id < b.id ? 1 : -1));
  }, [items, search, hits]);
  const groups = useMemo(() => groupByDay(visible), [visible]);

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="space-y-2 border-b border-line p-3">
        <div className="flex items-center gap-2">
          <div
            role="group"
            aria-label="Live updates"
            className="inline-flex shrink-0 rounded-md bg-surface-3 p-0.5"
          >
            <button
              aria-pressed={!paused}
              onClick={() => onPausedChange(false)}
              className={`inline-flex h-6 cursor-pointer items-center gap-1 rounded px-2 text-xs font-medium ${
                !paused ? 'bg-surface text-fg shadow-card' : 'text-fg-muted hover:text-fg'
              }`}
            >
              <Play className="size-3" aria-hidden /> Live
            </button>
            <button
              aria-pressed={paused}
              onClick={() => onPausedChange(true)}
              className={`inline-flex h-6 cursor-pointer items-center gap-1 rounded px-2 text-xs font-medium ${
                paused ? 'bg-surface text-fg shadow-card' : 'text-fg-muted hover:text-fg'
              }`}
            >
              <Pause className="size-3" aria-hidden /> Pause
            </button>
          </div>
          <div className="relative min-w-0 flex-1">
            <Search
              className="pointer-events-none absolute top-1/2 left-2 size-3.5 -translate-y-1/2 text-fg-subtle"
              aria-hidden
            />
            <input
              type="search"
              value={search}
              onChange={(e) => onSearchChange(e.target.value)}
              placeholder="Search requests"
              title="Searches method, path, query, headers and body text"
              aria-label="Filter requests"
              className="h-7 w-full rounded-md border border-line-strong bg-surface pr-7 pl-7 text-xs placeholder:text-fg-subtle focus:border-accent focus:outline-none [&::-webkit-search-cancel-button]:hidden"
            />
            {search && (
              <button
                onClick={() => onSearchChange('')}
                aria-label="Clear filter"
                className="absolute top-1/2 right-1.5 grid size-5 -translate-y-1/2 cursor-pointer place-items-center rounded text-fg-subtle hover:text-fg"
              >
                <X className="size-3.5" aria-hidden />
              </button>
            )}
          </div>
        </div>
        {search.trim().length >= MIN_SEARCH_LENGTH &&
          searchResults &&
          searchResults.status !== 'idle' && (
            <p role="status" className="text-[11px] text-fg-subtle">
              {searchResults.status === 'loading' && 'Searching headers and bodies…'}
              {searchResults.status === 'error' &&
                'Header and body search is unavailable. Showing method and path matches only.'}
              {searchResults.status === 'ready' &&
                searchResults.truncated &&
                'Showing the newest matches only. Narrow the search to see the rest.'}
            </p>
          )}
        {picking && (
          <div
            role="status"
            className="flex items-center justify-between gap-2 rounded-md bg-accent-soft px-2.5 py-1.5 text-xs font-medium text-accent"
          >
            Choose the request to compare with
            <button onClick={onCancelPicking} className="cursor-pointer underline">
              Cancel
            </button>
          </div>
        )}
        {paused && pendingCount > 0 && (
          <button
            onClick={() => onPausedChange(false)}
            className="flex w-full cursor-pointer items-center justify-between rounded-md bg-accent-soft px-2.5 py-1.5 text-xs font-medium text-accent"
          >
            {pendingCount} new {pendingCount === 1 ? 'request' : 'requests'} while paused
            <span className="underline">Resume</span>
          </button>
        )}
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto" role="region" aria-label="Captured requests">
        {loading ? (
          <div className="space-y-2 p-3" aria-busy="true">
            {Array.from({ length: 5 }, (_, i) => (
              <Skeleton key={i} className="h-11" />
            ))}
          </div>
        ) : items.length === 0 ? (
          <p className="p-6 text-center text-[13px] text-fg-muted">No requests yet.</p>
        ) : visible.length === 0 ? (
          <p className="p-6 text-center text-[13px] text-fg-muted">No requests match “{search}”.</p>
        ) : (
          groups.map((group) => (
            <div key={group.label}>
              <h3 className="sticky top-0 z-10 border-b border-line bg-surface-2/95 px-3 py-1 text-[11px] font-semibold tracking-wide text-fg-subtle uppercase backdrop-blur">
                {group.label}
              </h3>
              {group.items.map((item) => (
                <button
                  key={item.id}
                  aria-current={item.id === selectedId}
                  onClick={() => onSelect(item.id)}
                  className={`relative block w-full cursor-pointer border-b border-line px-3 py-2 text-left hover:bg-surface-2 ${
                    item.id === selectedId ? 'bg-accent-soft hover:bg-accent-soft' : ''
                  } ${fresh.has(item.id) ? 'rb-flash' : ''}`}
                >
                  {item.id === selectedId && (
                    <span className="absolute inset-y-0 left-0 w-0.5 bg-accent" aria-hidden />
                  )}
                  <span className="flex items-center gap-2">
                    {compareLabels &&
                      (item.id === compareLabels.a || item.id === compareLabels.b) && (
                        <span
                          className="grid size-4 shrink-0 place-items-center rounded bg-accent text-[10px] font-semibold text-accent-fg"
                          title={item.id === compareLabels.a ? 'Request A' : 'Request B'}
                        >
                          {item.id === compareLabels.a ? 'A' : 'B'}
                        </span>
                      )}
                    <MethodBadge method={item.method} />
                    <span
                      className="min-w-0 flex-1 truncate font-mono text-[12.5px]"
                      title={item.path}
                    >
                      {item.path.replace(/^\/b\/[^/]+/, '') || '/'}
                    </span>
                    <time
                      dateTime={item.receivedAt}
                      className="shrink-0 text-[11px] text-fg-subtle tabular-nums"
                    >
                      {formatTime(item.receivedAt)}
                    </time>
                  </span>
                  <span className="mt-0.5 block truncate pl-[66px] text-[11px] text-fg-subtle">
                    {item.contentType ?? 'no content type'} · {formatBytes(item.sizeBytes)}
                    {foundIn(hits?.get(item.id)?.matches)}
                  </span>
                </button>
              ))}
            </div>
          ))
        )}
        {hasMore && !loading && (
          <div className="p-3">
            <Button className="w-full" onClick={onLoadMore} disabled={loadingMore}>
              {loadingMore ? <Spinner className="size-3.5" /> : null}
              Load older requests
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}

function foundIn(matches: SearchField[] | undefined): string {
  const where = matches?.filter((m) => !HIDDEN_FIELDS.has(m));
  return where?.length ? ` · found in ${where.join(', ')}` : '';
}
