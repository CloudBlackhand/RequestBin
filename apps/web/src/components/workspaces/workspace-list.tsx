'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useState, type FormEvent } from 'react';
import { ApiError, workspaces as workspacesApi, type Workspace } from '@/lib/api';
import { useRequireSession } from '@/lib/use-session';
import { Button, Logo, ThemeToggle } from '@/components/ui';
import { UserMenu } from '@/components/auth/user-menu';
import { FormError, inputClass } from '@/components/auth/auth-shell';

const roleLabel: Record<Workspace['role'], string> = {
  owner: 'Owner',
  admin: 'Admin',
  member: 'Member',
  viewer: 'Viewer',
};

export function WorkspaceList() {
  const router = useRouter();
  const session = useRequireSession();
  const [items, setItems] = useState<Workspace[] | null>(null);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!session) return;
    workspacesApi
      .list(session.token)
      .then((res) => setItems(res.items))
      .catch(() => setItems([]));
  }, [session]);

  if (!session) return null;

  async function onCreate(e: FormEvent) {
    e.preventDefault();
    if (!session) return;
    setBusy(true);
    setError(null);
    try {
      const workspace = await workspacesApi.create(session.token, name.trim());
      router.push(`/workspaces/${workspace.id}`);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Something went wrong.');
      setBusy(false);
    }
  }

  return (
    <div className="flex min-h-full flex-col">
      <header className="flex h-12 items-center justify-between border-b border-line bg-surface px-4 sm:px-6">
        <Logo />
        <div className="flex items-center gap-2">
          <UserMenu session={session} />
          <ThemeToggle />
        </div>
      </header>
      <main className="mx-auto w-full max-w-2xl flex-1 px-4 py-8">
        <h1 className="text-2xl font-semibold tracking-tight">Your workspaces</h1>

        <form
          onSubmit={onCreate}
          className="mt-5 flex items-end gap-2 rounded-xl border border-line bg-surface p-4 shadow-card"
        >
          <label className="block flex-1">
            <span className="mb-1 block text-xs font-medium text-fg-muted">New workspace name</span>
            <input
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              maxLength={80}
              placeholder="Payments team"
              className={inputClass}
            />
          </label>
          <Button type="submit" variant="primary" loading={busy}>
            Create
          </Button>
        </form>
        <div className="mt-2">
          <FormError message={error} />
        </div>

        {items === null ? (
          <p className="mt-8 text-sm text-fg-muted">Loading…</p>
        ) : items.length === 0 ? (
          <p className="mt-8 text-sm text-fg-muted">
            None yet — create one above, or accept an invitation link.
          </p>
        ) : (
          <ul className="mt-6 divide-y divide-line overflow-hidden rounded-lg border border-line bg-surface">
            {items.map((w) => (
              <li key={w.id}>
                <a
                  href={`/workspaces/${w.id}`}
                  className="flex items-center justify-between gap-3 px-4 py-3 hover:bg-surface-2"
                >
                  <span className="min-w-0">
                    <span className="block truncate text-sm font-medium">{w.name}</span>
                    {w.retentionSeconds !== null && (
                      <span className="block text-xs text-fg-subtle">
                        keeps bins for {Math.round(w.retentionSeconds / 86400)}d
                      </span>
                    )}
                  </span>
                  <span className="shrink-0 rounded-full bg-surface-3 px-2 py-0.5 text-xs text-fg-muted">
                    {roleLabel[w.role]}
                  </span>
                </a>
              </li>
            ))}
          </ul>
        )}
      </main>
    </div>
  );
}
