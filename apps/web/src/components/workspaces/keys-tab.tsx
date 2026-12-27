'use client';

import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { ApiError, workspaces as workspacesApi, type ApiKey, type Workspace } from '@/lib/api';
import { formatRelative } from '@/lib/format';
import type { StoredSession } from '@/lib/session';
import { Button, CopyButton } from '@/components/ui';
import { FormError, inputClass } from '@/components/auth/auth-shell';

/** Workspace API keys for automation. The secret is shown once, at creation. */
export function KeysTab({ session, workspace }: { session: StoredSession; workspace: Workspace }) {
  const [keys, setKeys] = useState<ApiKey[] | null>(null);
  const [name, setName] = useState('');
  const [role, setRole] = useState<'viewer' | 'member'>('member');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [created, setCreated] = useState<{ name: string; token: string } | null>(null);

  const reload = useCallback(() => {
    workspacesApi
      .keys(session.token, workspace.id)
      .then((res) => setKeys(res.items))
      .catch(() => setKeys([]));
  }, [session.token, workspace.id]);

  useEffect(reload, [reload]);

  async function onCreate(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const key = await workspacesApi.createKey(session.token, workspace.id, {
        name: name.trim(),
        role,
      });
      setCreated({ name: key.name, token: key.token });
      setName('');
      reload();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Something went wrong.');
    } finally {
      setBusy(false);
    }
  }

  async function revoke(keyId: string) {
    setError(null);
    try {
      await workspacesApi.revokeKey(session.token, workspace.id, keyId);
      reload();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Something went wrong.');
    }
  }

  const active = (keys ?? []).filter((k) => !k.revokedAt);
  const revoked = (keys ?? []).filter((k) => k.revokedAt);

  return (
    <div className="flex flex-col gap-6">
      <form
        onSubmit={onCreate}
        className="flex flex-col gap-3 rounded-xl border border-line bg-surface p-4 shadow-card"
      >
        <div className="flex items-end gap-2">
          <label className="block flex-1">
            <span className="mb-1 block text-xs font-medium text-fg-muted">New API key</span>
            <input
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              maxLength={80}
              placeholder="CI webhook forwarder"
              className={inputClass}
            />
          </label>
          <label className="block">
            <span className="mb-1 block text-xs font-medium text-fg-muted">role</span>
            <select
              value={role}
              onChange={(e) => setRole(e.target.value as 'viewer' | 'member')}
              className="h-9 rounded-md border border-line-strong bg-surface px-2 text-sm"
            >
              <option value="viewer">viewer</option>
              <option value="member">member</option>
            </select>
          </label>
          <Button type="submit" variant="primary" loading={busy}>
            Create key
          </Button>
        </div>
        <p className="text-xs text-fg-subtle">
          Keys automate against this workspace — member keys write, viewer keys only read. A key
          never manages people or other keys.
        </p>
        <FormError message={error} />
        {created && (
          <div className="flex items-center gap-2 rounded-md border border-warning/40 bg-warning-soft px-3 py-2">
            <p className="min-w-0 flex-1">
              <span className="block text-xs font-medium">
                Copy “{created.name}” now — this is the only time it is shown
              </span>
              <span className="block truncate font-mono text-xs break-all">{created.token}</span>
            </p>
            <CopyButton text={created.token} label="Copy key" />
          </div>
        )}
      </form>

      {keys === null ? (
        <p className="text-sm text-fg-muted">Loading…</p>
      ) : active.length === 0 && revoked.length === 0 ? (
        <p className="text-sm text-fg-muted">No keys yet.</p>
      ) : (
        <ul className="divide-y divide-line overflow-hidden rounded-lg border border-line bg-surface">
          {active.map((k) => (
            <li key={k.id} className="flex items-center justify-between gap-3 px-4 py-2.5">
              <span className="min-w-0">
                <span className="block truncate text-sm font-medium">{k.name}</span>
                <span className="block text-xs text-fg-subtle">
                  {k.role} · created {formatRelative(k.createdAt)}
                  {k.createdBy ? ` by ${k.createdBy}` : ''}
                  {k.expiresAt ? ` · expires ${formatRelative(k.expiresAt)}` : ''}
                </span>
              </span>
              <Button variant="danger" size="sm" onClick={() => revoke(k.id)}>
                Revoke
              </Button>
            </li>
          ))}
          {revoked.map((k) => (
            <li
              key={k.id}
              className="flex items-center justify-between gap-3 px-4 py-2.5 opacity-60"
            >
              <span className="min-w-0">
                <span className="block truncate text-sm line-through">{k.name}</span>
                <span className="block text-xs text-fg-subtle">
                  revoked {k.revokedAt ? formatRelative(k.revokedAt) : ''}
                </span>
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
