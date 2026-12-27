'use client';

import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import { ApiError, workspaces as workspacesApi, type Workspace } from '@/lib/api';
import type { StoredSession } from '@/lib/session';
import { Button } from '@/components/ui';
import { FormError, inputClass } from '@/components/auth/auth-shell';

/** Rename, the retention cap, and deleting the whole workspace. */
export function SettingsTab({
  session,
  workspace,
  onChanged,
}: {
  session: StoredSession;
  workspace: Workspace;
  onChanged: (w: Workspace) => void;
}) {
  const router = useRouter();
  const [name, setName] = useState(workspace.name);
  const [nameBusy, setNameBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  const [retentionDays, setRetentionDays] = useState(
    workspace.retentionSeconds !== null ? String(workspace.retentionSeconds / 86_400) : '',
  );
  const [retentionBusy, setRetentionBusy] = useState(false);

  const [confirming, setConfirming] = useState(false);
  const [confirmName, setConfirmName] = useState('');
  const isOwner = workspace.role === 'owner';

  async function saveName(e: FormEvent) {
    e.preventDefault();
    setNameBusy(true);
    setError(null);
    setSaved(false);
    try {
      onChanged(await workspacesApi.update(session.token, workspace.id, { name: name.trim() }));
      setSaved(true);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Something went wrong.');
    } finally {
      setNameBusy(false);
    }
  }

  async function saveRetention(e: FormEvent) {
    e.preventDefault();
    setRetentionBusy(true);
    setError(null);
    setSaved(false);
    try {
      const days = retentionDays.trim() === '' ? null : Number(retentionDays);
      const updated = await workspacesApi.update(session.token, workspace.id, {
        retentionSeconds: days === null ? null : Math.round(days * 86_400),
      });
      onChanged(updated);
      setRetentionDays(
        updated.retentionSeconds !== null ? String(updated.retentionSeconds / 86_400) : '',
      );
      setSaved(true);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Something went wrong.');
    } finally {
      setRetentionBusy(false);
    }
  }

  async function deleteWorkspace() {
    setError(null);
    try {
      await workspacesApi.remove(session.token, workspace.id);
      router.push('/workspaces');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Something went wrong.');
    }
  }

  return (
    <div className="flex flex-col gap-6">
      <form
        onSubmit={saveName}
        className="flex items-end gap-2 rounded-xl border border-line bg-surface p-4 shadow-card"
      >
        <label className="block flex-1">
          <span className="mb-1 block text-xs font-medium text-fg-muted">Workspace name</span>
          <input
            required
            value={name}
            onChange={(e) => setName(e.target.value)}
            maxLength={80}
            className={inputClass}
          />
        </label>
        <Button type="submit" loading={nameBusy} disabled={name.trim() === workspace.name}>
          Rename
        </Button>
      </form>

      <form
        onSubmit={saveRetention}
        className="flex flex-col gap-3 rounded-xl border border-line bg-surface p-4 shadow-card"
      >
        <div className="flex items-end gap-2">
          <label className="block flex-1">
            <span className="mb-1 block text-xs font-medium text-fg-muted">
              Keep bins and audit entries for (days)
            </span>
            <input
              type="number"
              min={1}
              step="any"
              value={retentionDays}
              onChange={(e) => setRetentionDays(e.target.value)}
              placeholder="Empty means forever"
              className={inputClass}
            />
          </label>
          <Button type="submit" loading={retentionBusy}>
            Save
          </Button>
        </div>
        <p className="text-xs text-fg-subtle">
          Data past the cap is physically deleted on a schedule — there is no undo. Leave empty to
          keep everything.
        </p>
      </form>

      {saved && <p className="text-[13px] text-success">Saved.</p>}
      <FormError message={error} />

      {isOwner && (
        <section className="rounded-xl border border-danger/40 bg-surface p-4 shadow-card">
          <h2 className="text-sm font-semibold text-danger">Delete this workspace</h2>
          <p className="mt-1 text-xs text-fg-muted">
            Deletes every bin, request, key and audit entry of the workspace. Members lose access
            immediately. There is no undo.
          </p>
          {!confirming ? (
            <Button variant="danger" size="sm" className="mt-3" onClick={() => setConfirming(true)}>
              Delete workspace…
            </Button>
          ) : (
            <div className="mt-3 flex flex-col gap-2">
              <label className="block">
                <span className="mb-1 block text-xs font-medium text-fg-muted">
                  Type “{workspace.name}” to confirm
                </span>
                <input
                  value={confirmName}
                  onChange={(e) => setConfirmName(e.target.value)}
                  className={inputClass}
                />
              </label>
              <div className="flex gap-2">
                <Button
                  variant="danger"
                  size="sm"
                  disabled={confirmName !== workspace.name}
                  onClick={deleteWorkspace}
                >
                  Delete forever
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    setConfirming(false);
                    setConfirmName('');
                  }}
                >
                  Cancel
                </Button>
              </div>
            </div>
          )}
        </section>
      )}
    </div>
  );
}
