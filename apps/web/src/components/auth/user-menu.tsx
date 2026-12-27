'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ApiError, auth } from '@/lib/api';
import type { StoredSession } from '@/lib/session';
import { signOut } from '@/lib/use-session';
import { Button } from '@/components/ui';
import { FormError, inputClass } from './auth-shell';

/** The account chip in app headers: who you are, change password, sign out. */
export function UserMenu({ session }: { session: StoredSession }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [changingPassword, setChangingPassword] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onClick = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onClick);
    return () => document.removeEventListener('mousedown', onClick);
  }, [open]);

  return (
    <div className="relative" ref={ref}>
      <button
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-haspopup="menu"
        className="flex h-8 items-center gap-1.5 rounded-md px-2 text-[13px] font-medium text-fg-muted hover:bg-surface-3 hover:text-fg"
      >
        <span className="flex size-5 items-center justify-center rounded-full bg-accent-soft text-[10px] font-semibold text-accent">
          {session.user.name.slice(0, 1).toUpperCase()}
        </span>
        <span className="hidden max-w-40 truncate sm:inline">{session.user.name}</span>
      </button>
      {open && (
        <div
          role="menu"
          className="absolute right-0 z-40 mt-1 w-44 overflow-hidden rounded-lg border border-line bg-surface shadow-lg"
        >
          <p className="truncate border-b border-line px-3 py-2 text-xs text-fg-subtle">
            {session.user.email}
          </p>
          <button
            role="menuitem"
            className="block w-full px-3 py-2 text-left text-[13px] hover:bg-surface-2"
            onClick={() => {
              setOpen(false);
              setChangingPassword(true);
            }}
          >
            Change password
          </button>
          <button
            role="menuitem"
            className="block w-full px-3 py-2 text-left text-[13px] text-danger hover:bg-surface-2"
            onClick={async () => {
              await signOut(session);
              router.push('/');
            }}
          >
            Sign out
          </button>
        </div>
      )}
      {changingPassword && (
        <PasswordDialog session={session} onClose={() => setChangingPassword(false)} />
      )}
    </div>
  );
}

function PasswordDialog({ session, onClose }: { session: StoredSession; onClose: () => void }) {
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await auth.changePassword(session.token, current, next);
      setDone(true);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Something went wrong.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Change password"
      onClick={(e) => e.target === e.currentTarget && onClose()}
    >
      <form
        onSubmit={onSubmit}
        className="flex w-full max-w-sm flex-col gap-3 rounded-xl border border-line bg-surface p-5 shadow-lg"
      >
        <h2 className="text-sm font-semibold">Change password</h2>
        {done ? (
          <>
            <p className="text-[13px] text-success">
              Password changed. Other sessions were signed out.
            </p>
            <Button onClick={onClose} className="self-end">
              Done
            </Button>
          </>
        ) : (
          <>
            <input
              type="password"
              required
              autoComplete="current-password"
              placeholder="Current password"
              value={current}
              onChange={(e) => setCurrent(e.target.value)}
              className={inputClass}
            />
            <input
              type="password"
              required
              autoComplete="new-password"
              placeholder="New password"
              value={next}
              onChange={(e) => setNext(e.target.value)}
              className={inputClass}
            />
            <FormError message={error} />
            <div className="flex justify-end gap-2">
              <Button variant="ghost" onClick={onClose} type="button">
                Cancel
              </Button>
              <Button type="submit" variant="primary" loading={busy}>
                Change
              </Button>
            </div>
          </>
        )}
      </form>
    </div>
  );
}
