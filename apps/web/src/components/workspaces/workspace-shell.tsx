'use client';

import { useEffect, useState } from 'react';
import { workspaces as workspacesApi, type Workspace } from '@/lib/api';
import { useRequireSession } from '@/lib/use-session';
import { Logo, ThemeToggle } from '@/components/ui';
import { UserMenu } from '@/components/auth/user-menu';
import { BinsTab } from './bins-tab';
import { MembersTab } from './members-tab';
import { KeysTab } from './keys-tab';
import { AuditTab } from './audit-tab';
import { SettingsTab } from './settings-tab';

type Tab = 'bins' | 'members' | 'keys' | 'audit' | 'settings';

const tabs: { id: Tab; label: string; adminOnly?: boolean }[] = [
  { id: 'bins', label: 'Bins' },
  { id: 'members', label: 'Members' },
  { id: 'keys', label: 'API keys', adminOnly: true },
  { id: 'audit', label: 'Audit log', adminOnly: true },
  { id: 'settings', label: 'Settings', adminOnly: true },
];

const adminish = (role: Workspace['role']) => role === 'admin' || role === 'owner';

export function WorkspaceShell({ workspaceId }: { workspaceId: string }) {
  const session = useRequireSession();
  const [workspace, setWorkspace] = useState<Workspace | null>(null);
  const [missing, setMissing] = useState(false);
  const [tab, setTab] = useState<Tab>('bins');

  useEffect(() => {
    if (!session) return;
    workspacesApi
      .get(session.token, workspaceId)
      .then(setWorkspace)
      .catch(() => setMissing(true));
  }, [session, workspaceId]);

  if (!session) return null;
  if (missing) {
    return (
      <div className="flex min-h-full flex-col">
        <header className="flex h-12 items-center justify-between border-b border-line bg-surface px-4 sm:px-6">
          <Logo />
          <ThemeToggle />
        </header>
        <main className="mx-auto w-full max-w-2xl flex-1 px-4 py-12">
          <p className="text-sm text-fg-muted">
            This workspace does not exist, or you are not a member of it.
          </p>
        </main>
      </div>
    );
  }
  if (!workspace) {
    return (
      <div className="flex min-h-full flex-col">
        <header className="flex h-12 items-center justify-between border-b border-line bg-surface px-4 sm:px-6">
          <Logo />
          <ThemeToggle />
        </header>
        <main className="mx-auto w-full max-w-4xl flex-1 px-4 py-8">
          <p className="text-sm text-fg-muted">Loading…</p>
        </main>
      </div>
    );
  }

  const isAdmin = adminish(workspace.role);
  const visibleTabs = tabs.filter((t) => !t.adminOnly || isAdmin);
  const active = visibleTabs.some((t) => t.id === tab) ? tab : 'bins';

  return (
    <div className="flex min-h-full flex-col">
      <header className="flex h-12 items-center justify-between border-b border-line bg-surface px-4 sm:px-6">
        <div className="flex items-center gap-3">
          <Logo />
          <span className="text-fg-subtle">/</span>
          <a href="/workspaces" className="text-sm text-fg-muted hover:text-fg">
            Workspaces
          </a>
          <span className="text-fg-subtle">/</span>
          <span className="truncate text-sm font-medium">{workspace.name}</span>
        </div>
        <div className="flex items-center gap-2">
          <UserMenu session={session} />
          <ThemeToggle />
        </div>
      </header>
      <nav className="border-b border-line bg-surface px-4 sm:px-6">
        <div className="flex gap-1" role="tablist" aria-label="Workspace sections">
          {visibleTabs.map((t) => (
            <button
              key={t.id}
              role="tab"
              aria-selected={active === t.id}
              onClick={() => setTab(t.id)}
              className={`border-b-2 px-3 py-2.5 text-[13px] font-medium transition-colors ${
                active === t.id
                  ? 'border-accent text-fg'
                  : 'border-transparent text-fg-muted hover:text-fg'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
      </nav>
      <main className="mx-auto w-full max-w-4xl flex-1 px-4 py-6">
        {active === 'bins' && <BinsTab session={session} workspace={workspace} />}
        {active === 'members' && <MembersTab session={session} workspace={workspace} />}
        {active === 'keys' && isAdmin && <KeysTab session={session} workspace={workspace} />}
        {active === 'audit' && isAdmin && <AuditTab session={session} workspace={workspace} />}
        {active === 'settings' && isAdmin && (
          <SettingsTab session={session} workspace={workspace} onChanged={setWorkspace} />
        )}
      </main>
    </div>
  );
}
