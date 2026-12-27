'use client';

import { Clock, Search } from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import {
  ApiError,
  workspaces as workspacesApi,
  api,
  type Workspace,
  type WorkspaceBin,
} from '@/lib/api';
import { formatRemaining } from '@/lib/format';
import type { StoredSession } from '@/lib/session';
import type { WorkspaceSearchHit } from '@requestbin/shared';
import { Button } from '@/components/ui';
import { FormError, inputClass } from '@/components/auth/auth-shell';

/** The workspace's bins: create them here, search across them, jump into a dashboard. */
export function BinsTab({ session, workspace }: { session: StoredSession; workspace: Workspace }) {
  const [bins, setBins] = useState<WorkspaceBin[] | null>(null);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [hits, setHits] = useState<WorkspaceSearchHit[] | null>(null);
  const [searching, setSearching] = useState(false);

  const canWrite = workspace.role !== 'viewer';

  useEffect(() => {
    workspacesApi
      .bins(session.token, workspace.id)
      .then((res) => setBins(res.items))
      .catch(() => setBins([]));
  }, [session.token, workspace.id]);

  // Server-side search across every bin, debounced like the dashboard's single-bin search.
  useEffect(() => {
    const q = query.trim();
    if (q.length < 2) {
      setHits(null);
      return;
    }
    const timer = setTimeout(async () => {
      setSearching(true);
      try {
        const res = await workspacesApi.search(session.token, workspace.id, q);
        setHits(res.items);
      } catch {
        setHits([]);
      } finally {
        setSearching(false);
      }
    }, 300);
    return () => clearTimeout(timer);
  }, [query, session.token, workspace.id]);

  async function onCreate(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const bin = await api.createBin(
        { workspaceId: workspace.id, ...(name.trim() && { name: name.trim() }) },
        session.token,
      );
      window.location.href = `/dashboard/${bin.id}`;
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Something went wrong.');
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col gap-6">
      {canWrite && (
        <form
          onSubmit={onCreate}
          className="flex items-end gap-2 rounded-xl border border-line bg-surface p-4 shadow-card"
        >
          <label className="block flex-1">
            <span className="mb-1 block text-xs font-medium text-fg-muted">
              New bin in this workspace
            </span>
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              maxLength={100}
              placeholder="Stripe webhooks (staging)"
              className={inputClass}
            />
          </label>
          <Button type="submit" variant="primary" loading={busy}>
            Create bin
          </Button>
        </form>
      )}
      <FormError message={error} />

      <label className="relative block">
        <Search
          className="pointer-events-none absolute top-2.5 left-3 size-4 text-fg-subtle"
          aria-hidden
        />
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search every bin of the workspace…"
          aria-label="Search every bin of the workspace"
          className={`${inputClass} pl-9`}
        />
      </label>

      {hits !== null ? (
        <section aria-label="Search results">
          <p className="mb-2 text-xs text-fg-subtle">
            {searching
              ? 'Searching…'
              : hits.length === 0
                ? 'No matches.'
                : `${hits.length} match${hits.length === 1 ? '' : 'es'}`}
          </p>
          <ul className="divide-y divide-line overflow-hidden rounded-lg border border-line bg-surface">
            {hits.map((hit) => (
              <li key={hit.id}>
                <a
                  href={`/dashboard/${hit.binId}?request=${hit.id}`}
                  className="flex items-center justify-between gap-3 px-3 py-2.5 hover:bg-surface-2"
                >
                  <span className="min-w-0">
                    <span className="block truncate font-mono text-xs">{hit.path}</span>
                    <span className="block text-xs text-fg-subtle">
                      in {hit.binName ?? hit.binId} · found in {hit.matches.join(', ')}
                    </span>
                  </span>
                  <span className="shrink-0 rounded bg-surface-3 px-1.5 py-0.5 font-mono text-[11px] text-fg-muted">
                    {hit.method}
                  </span>
                </a>
              </li>
            ))}
          </ul>
        </section>
      ) : bins === null ? (
        <p className="text-sm text-fg-muted">Loading…</p>
      ) : bins.length === 0 ? (
        <p className="text-sm text-fg-muted">No bins yet in this workspace.</p>
      ) : (
        <ul className="divide-y divide-line overflow-hidden rounded-lg border border-line bg-surface">
          {bins.map((b) => (
            <li key={b.id}>
              <a
                href={`/dashboard/${b.id}`}
                className="flex items-center justify-between gap-3 px-4 py-3 hover:bg-surface-2"
              >
                <span className="min-w-0">
                  <span className="block truncate text-sm font-medium">
                    {b.name ?? 'Untitled bin'}
                  </span>
                  <span className="block text-xs text-fg-subtle">
                    {b.requestCount} request{b.requestCount === 1 ? '' : 's'}
                  </span>
                </span>
                <span className="inline-flex shrink-0 items-center gap-1 text-xs text-fg-muted">
                  <Clock className="size-3" aria-hidden />
                  {formatRemaining(b.expiresAt) ?? 'expired'}
                </span>
              </a>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
