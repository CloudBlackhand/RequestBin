'use client';

import { useEffect, useState } from 'react';
import { auth } from '@/lib/api';
import { getSession, type StoredSession } from '@/lib/session';
import { UserMenu } from './user-menu';

type State =
  { kind: 'loading' } | { kind: 'off' } | { kind: 'out' } | { kind: 'in'; session: StoredSession };

/**
 * The account corner of public pages. Renders nothing when the install has no accounts,
 * a sign-in link when it does, and the user menu when signed in.
 */
export function AccountNav() {
  const [state, setState] = useState<State>({ kind: 'loading' });

  useEffect(() => {
    auth
      .config()
      .then((config) => {
        if (config.mode === 'off') {
          setState({ kind: 'off' });
          return;
        }
        const session = getSession();
        setState(session ? { kind: 'in', session } : { kind: 'out' });
      })
      .catch(() => setState({ kind: 'off' }));
  }, []);

  if (state.kind === 'loading' || state.kind === 'off') return null;
  if (state.kind === 'in') {
    return (
      <span className="flex items-center gap-2">
        <a
          href="/workspaces"
          className="inline-flex h-7 items-center rounded-md border border-line-strong bg-surface px-2.5 text-xs font-medium hover:bg-surface-2"
        >
          Workspaces
        </a>
        <UserMenu session={state.session} />
      </span>
    );
  }
  return (
    <a
      href="/login"
      className="inline-flex h-7 items-center rounded-md border border-line-strong bg-surface px-2.5 text-xs font-medium hover:bg-surface-2"
    >
      Sign in
    </a>
  );
}
