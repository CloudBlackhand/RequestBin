'use client';

import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  ApiError,
  workspaces as workspacesApi,
  type Invite,
  type Member,
  type Workspace,
} from '@/lib/api';
import { formatRelative } from '@/lib/format';
import type { StoredSession } from '@/lib/session';
import { Button, CopyButton } from '@/components/ui';
import { FormError, inputClass } from '@/components/auth/auth-shell';

const roles: Workspace['role'][] = ['viewer', 'member', 'admin', 'owner'];

function RoleBadge({ role }: { role: Workspace['role'] }) {
  return (
    <span className="rounded-full bg-surface-3 px-2 py-0.5 text-xs text-fg-muted">{role}</span>
  );
}

/** People and invitations. Everyone sees the list; only admins manage it. */
export function MembersTab({
  session,
  workspace,
}: {
  session: StoredSession;
  workspace: Workspace;
}) {
  const [members, setMembers] = useState<Member[] | null>(null);
  const [invites, setInvites] = useState<Invite[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const isAdmin = workspace.role === 'admin' || workspace.role === 'owner';

  const reload = useCallback(() => {
    workspacesApi
      .members(session.token, workspace.id)
      .then((res) => setMembers(res.items))
      .catch(() => setMembers([]));
    if (isAdmin) {
      workspacesApi
        .invites(session.token, workspace.id)
        .then((res) => setInvites(res.items))
        .catch(() => setInvites([]));
    }
  }, [session.token, workspace.id, isAdmin]);

  useEffect(reload, [reload]);

  async function changeRole(userId: string, role: Workspace['role']) {
    setError(null);
    try {
      await workspacesApi.changeRole(session.token, workspace.id, userId, role);
      reload();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Something went wrong.');
    }
  }

  async function removeMember(userId: string) {
    setError(null);
    try {
      await workspacesApi.removeMember(session.token, workspace.id, userId);
      reload();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Something went wrong.');
    }
  }

  if (members === null) return <p className="text-sm text-fg-muted">Loading…</p>;

  return (
    <div className="flex flex-col gap-6">
      {isAdmin && <InviteForm session={session} workspaceId={workspace.id} onCreated={reload} />}
      <FormError message={error} />

      <section>
        <h2 className="mb-2 text-sm font-semibold">People</h2>
        <ul className="divide-y divide-line overflow-hidden rounded-lg border border-line bg-surface">
          {members.map((m) => {
            const isYou = m.userId === session.user.id;
            const canManage =
              isAdmin &&
              !isYou &&
              // Owners are untouchable except by other owners; the API enforces the rest.
              (m.role !== 'owner' || workspace.role === 'owner');
            return (
              <li key={m.userId} className="flex items-center justify-between gap-3 px-4 py-3">
                <span className="min-w-0">
                  <span className="block truncate text-sm font-medium">
                    {m.name}
                    {isYou && <span className="ml-1 text-xs text-fg-subtle">(you)</span>}
                  </span>
                  <span className="block truncate text-xs text-fg-subtle">{m.email}</span>
                </span>
                <span className="flex shrink-0 items-center gap-2">
                  {canManage ? (
                    <>
                      <select
                        aria-label={`Role of ${m.name}`}
                        value={m.role}
                        onChange={(e) => changeRole(m.userId, e.target.value as Workspace['role'])}
                        className="h-7 rounded-md border border-line-strong bg-surface px-1.5 text-xs"
                      >
                        {roles.map((r) => (
                          <option key={r} value={r}>
                            {r}
                          </option>
                        ))}
                      </select>
                      <Button
                        variant="danger"
                        size="sm"
                        onClick={() => removeMember(m.userId)}
                        aria-label={`Remove ${m.name}`}
                      >
                        Remove
                      </Button>
                    </>
                  ) : (
                    <RoleBadge role={m.role} />
                  )}
                </span>
              </li>
            );
          })}
        </ul>
      </section>

      {isAdmin && invites !== null && invites.length > 0 && (
        <section>
          <h2 className="mb-2 text-sm font-semibold">Open invitations</h2>
          <ul className="divide-y divide-line overflow-hidden rounded-lg border border-line bg-surface">
            {invites.map((inv) => (
              <li key={inv.id} className="flex items-center justify-between gap-3 px-4 py-2.5">
                <span className="min-w-0">
                  <span className="block text-sm">
                    <RoleBadge role={inv.role} />{' '}
                    {inv.email && <span className="text-xs text-fg-muted">for {inv.email}</span>}
                  </span>
                  <span className="block text-xs text-fg-subtle">
                    expires {formatRelative(inv.expiresAt)}
                  </span>
                </span>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={async () => {
                    await workspacesApi.revokeInvite(session.token, workspace.id, inv.id);
                    reload();
                  }}
                >
                  Revoke
                </Button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

function InviteForm({
  session,
  workspaceId,
  onCreated,
}: {
  session: StoredSession;
  workspaceId: string;
  onCreated: () => void;
}) {
  const [role, setRole] = useState<Workspace['role']>('member');
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [link, setLink] = useState<string | null>(null);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setLink(null);
    try {
      const inv = await workspacesApi.invite(session.token, workspaceId, {
        role,
        ...(email.trim() && { email: email.trim() }),
      });
      setLink(`${window.location.origin}/invite#token=${inv.token}`);
      setEmail('');
      onCreated();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Something went wrong.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <form
      onSubmit={onSubmit}
      className="flex flex-col gap-3 rounded-xl border border-line bg-surface p-4 shadow-card"
    >
      <div className="flex items-end gap-2">
        <label className="block flex-1">
          <span className="mb-1 block text-xs font-medium text-fg-muted">
            Invite someone (email optional)
          </span>
          <input
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="teammate@example.com"
            className={inputClass}
          />
        </label>
        <label className="block">
          <span className="mb-1 block text-xs font-medium text-fg-muted">as</span>
          <select
            value={role}
            onChange={(e) => setRole(e.target.value as Workspace['role'])}
            className="h-9 rounded-md border border-line-strong bg-surface px-2 text-sm"
          >
            {roles.map((r) => (
              <option key={r} value={r}>
                {r}
              </option>
            ))}
          </select>
        </label>
        <Button type="submit" variant="primary" loading={busy}>
          Invite
        </Button>
      </div>
      <FormError message={error} />
      {link && (
        <div className="flex items-center gap-2 rounded-md bg-surface-2 px-3 py-2">
          <p className="min-w-0 flex-1">
            <span className="block text-xs font-medium text-fg-muted">
              Send this link — it works once, for one week
            </span>
            <span className="block truncate font-mono text-xs break-all">{link}</span>
          </p>
          <CopyButton text={link} label="Copy link" />
        </div>
      )}
    </form>
  );
}
