/** The signed-in session, kept in localStorage like the management tokens already are. */

export interface SessionUser {
  id: string;
  email: string;
  name: string;
}

export interface StoredSession {
  token: string;
  expiresAt: string;
  user: SessionUser;
}

const KEY = 'requestbin:session';

export function getSession(): StoredSession | null {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(KEY) ?? 'null');
    if (
      parsed &&
      typeof parsed === 'object' &&
      typeof (parsed as StoredSession).token === 'string' &&
      (parsed as StoredSession).user
    ) {
      const session = parsed as StoredSession;
      // An expired session is no session: the API would say 401 anyway.
      if (Date.parse(session.expiresAt) <= Date.now()) {
        clearSession();
        return null;
      }
      return session;
    }
    return null;
  } catch {
    return null;
  }
}

export function saveSession(session: StoredSession): void {
  localStorage.setItem(KEY, JSON.stringify(session));
}

export function clearSession(): void {
  localStorage.removeItem(KEY);
}
