'use client';

import { useCallback, useEffect, useState } from 'react';
import { ApiError, shares as sharesApi, type BinShare } from '@/lib/api';
import { formatRelative } from '@/lib/format';
import { Button, CopyButton } from '../ui';
import { FormError } from '../auth/auth-shell';

/**
 * Read-only links for people outside the workspace. The link sees requests with credentials
 * masked — always — and dies on its expiry or when revoked.
 */
export function ShareDialog({
  binId,
  token,
  onClose,
}: {
  binId: string;
  token: string;
  onClose: () => void;
}) {
  const [shares, setShares] = useState<BinShare[] | null>(null);
  const [ttlDays, setTtlDays] = useState('7');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [created, setCreated] = useState<string | null>(null);

  const reload = useCallback(() => {
    sharesApi
      .list(binId, token)
      .then((res) => setShares(res.items))
      .catch((err) => {
        setShares([]);
        if (err instanceof ApiError && err.status === 403) {
          setError('Your role in this workspace cannot manage share links.');
        }
      });
  }, [binId, token]);

  useEffect(reload, [reload]);

  async function create() {
    setBusy(true);
    setError(null);
    try {
      const share = await sharesApi.create(
        binId,
        token,
        Math.round(Number(ttlDays) * 86_400) || undefined,
      );
      setCreated(share.shareUrl);
      reload();
    } catch (err) {
      setError(
        err instanceof ApiError && err.status === 403
          ? 'Your role in this workspace cannot manage share links.'
          : err instanceof Error
            ? err.message
            : 'Something went wrong.',
      );
    } finally {
      setBusy(false);
    }
  }

  async function revoke(shareId: string) {
    setError(null);
    try {
      await sharesApi.revoke(binId, token, shareId);
      reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong.');
    }
  }

  const active = (shares ?? []).filter((s) => !s.revokedAt && Date.parse(s.expiresAt) > Date.now());

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Share read-only"
      onClick={(e) => e.target === e.currentTarget && onClose()}
    >
      <div className="flex w-full max-w-lg flex-col gap-4 rounded-xl border border-line bg-surface p-5 shadow-lg">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold">Share read-only</h2>
            <p className="mt-1 text-xs text-fg-muted">
              Anyone with the link sees the requests of this bin — headers and bodies with
              credentials masked, always. They cannot replay, clear or change anything.
            </p>
          </div>
          <Button variant="ghost" size="icon-sm" onClick={onClose} aria-label="Close">
            ✕
          </Button>
        </div>

        <div className="flex items-end gap-2">
          <label className="block flex-1">
            <span className="mb-1 block text-xs font-medium text-fg-muted">
              New link expires after (days, max 30)
            </span>
            <input
              type="number"
              min={1}
              max={30}
              value={ttlDays}
              onChange={(e) => setTtlDays(e.target.value)}
              className="h-9 w-full rounded-md border border-line-strong bg-surface px-3 text-sm focus:border-accent focus:outline-none"
            />
          </label>
          <Button variant="primary" onClick={create} loading={busy}>
            Create link
          </Button>
        </div>

        {created && (
          <div className="flex items-center gap-2 rounded-md border border-accent/40 bg-accent-soft px-3 py-2">
            <p className="min-w-0 flex-1">
              <span className="block text-xs font-medium">Link ready — copy it now</span>
              <span className="block truncate font-mono text-xs break-all">{created}</span>
            </p>
            <CopyButton text={created} label="Copy link" />
          </div>
        )}
        <FormError message={error} />

        {shares === null ? (
          <p className="text-xs text-fg-muted">Loading…</p>
        ) : active.length > 0 ? (
          <ul className="divide-y divide-line overflow-hidden rounded-lg border border-line">
            {active.map((s) => (
              <li key={s.id} className="flex items-center justify-between gap-3 px-3 py-2">
                <span className="min-w-0 text-xs text-fg-muted">
                  expires {formatRelative(s.expiresAt)}
                  {s.createdBy ? ` · by ${s.createdBy}` : ''}
                </span>
                <span className="flex shrink-0 items-center gap-1">
                  <CopyButton text={s.shareUrl} label="Copy" size="sm" />
                  <Button variant="ghost" size="sm" onClick={() => revoke(s.id)}>
                    Revoke
                  </Button>
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-xs text-fg-subtle">No active links.</p>
        )}
      </div>
    </div>
  );
}
