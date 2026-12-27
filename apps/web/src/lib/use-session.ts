'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { auth } from '@/lib/api';
import { clearSession, getSession, type StoredSession } from '@/lib/session';

export type SessionState =
  { kind: 'loading' } | { kind: 'out' } | { kind: 'in'; session: StoredSession };

/**
 * Resolves the stored session once on mount. Pages that need an account wait for `in`
 * and send `out` to the login page.
 */
export function useSession(): SessionState {
  const [state, setState] = useState<SessionState>({ kind: 'loading' });
  useEffect(() => {
    const session = getSession();
    setState(session ? { kind: 'in', session } : { kind: 'out' });
  }, []);
  return state;
}

/** Redirects to /login when there is no session; null while deciding or when leaving. */
export function useRequireSession(): StoredSession | null {
  const router = useRouter();
  const state = useSession();
  useEffect(() => {
    if (state.kind === 'out') router.replace('/login');
  }, [state.kind, router]);
  return state.kind === 'in' ? state.session : null;
}

export async function signOut(session: StoredSession): Promise<void> {
  try {
    await auth.logout(session.token);
  } catch {
    // Logging out locally matters more than the server knowing.
  }
  clearSession();
}
