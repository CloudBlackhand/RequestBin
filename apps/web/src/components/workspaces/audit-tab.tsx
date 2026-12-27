'use client';

import { useEffect, useState } from 'react';
import { workspaces as workspacesApi, type AuditEntry, type Workspace } from '@/lib/api';
import { formatRelative } from '@/lib/format';
import type { StoredSession } from '@/lib/session';
import { Button } from '@/components/ui';

/** What happened in the workspace, newest first. */
export function AuditTab({ session, workspace }: { session: StoredSession; workspace: Workspace }) {
  const [entries, setEntries] = useState<AuditEntry[] | null>(null);
  const [offset, setOffset] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const limit = 50;

  useEffect(() => {
    workspacesApi
      .audit(session.token, workspace.id, { limit: limit + 1, offset: 0 })
      .then((res) => {
        setHasMore(res.items.length > limit);
        setEntries(res.items.slice(0, limit));
        setOffset(0);
      })
      .catch(() => setEntries([]));
  }, [session.token, workspace.id]);

  async function loadMore() {
    const next = offset + limit;
    const res = await workspacesApi.audit(session.token, workspace.id, {
      limit: limit + 1,
      offset: next,
    });
    setHasMore(res.items.length > limit);
    setEntries([...(entries ?? []), ...res.items.slice(0, limit)]);
    setOffset(next);
  }

  if (entries === null) return <p className="text-sm text-fg-muted">Loading…</p>;
  if (entries.length === 0) return <p className="text-sm text-fg-muted">Nothing yet.</p>;

  return (
    <div className="flex flex-col gap-3">
      <ul className="divide-y divide-line overflow-hidden rounded-lg border border-line bg-surface">
        {entries.map((e) => (
          <li key={e.id} className="flex items-baseline justify-between gap-3 px-4 py-2.5">
            <span className="min-w-0 text-[13px]">
              <strong>{e.actorLabel}</strong> <span className="text-fg-muted">{describe(e)}</span>
            </span>
            <span className="shrink-0 text-xs text-fg-subtle">{formatRelative(e.createdAt)}</span>
          </li>
        ))}
      </ul>
      {hasMore && (
        <Button variant="secondary" size="sm" onClick={loadMore} className="self-start">
          Load more
        </Button>
      )}
    </div>
  );
}

/** Turns an audit entry into a sentence. Unknown future actions still render. */
function describe(entry: AuditEntry): string {
  const target = entry.targetLabel ?? entry.targetId ?? '';
  switch (entry.action) {
    case 'sign-in':
      return 'signed in';
    case 'retention-changed':
      return 'changed the retention policy';
    case 'invite-created':
      return `created an invitation${target ? ` for ${target}` : ''}`;
    case 'invite-revoked':
      return 'revoked an invitation';
    case 'invite-accepted':
      return 'joined through an invitation';
    case 'member-role-changed':
      return `changed the role of ${target}`;
    case 'member-removed':
      return `removed ${target}`;
    case 'key-created':
      return `created the key ${target}`;
    case 'key-revoked':
      return `revoked the key ${target}`;
    case 'bin-created':
      return `created the bin ${target}`;
    case 'bin-cleared':
      return `cleared the bin ${target}`;
    case 'bin-deleted':
      return `deleted the bin ${target}`;
    case 'share-created':
      return `created a read-only link for ${target}`;
    case 'share-revoked':
      return `revoked a read-only link for ${target}`;
    default:
      return `${entry.action.replaceAll('-', ' ')}${target ? ` ${target}` : ''}`;
  }
}
