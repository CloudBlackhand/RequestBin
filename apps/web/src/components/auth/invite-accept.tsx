'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useState, type FormEvent } from 'react';
import { ApiError, auth, invites, type InvitePreview } from '@/lib/api';
import { getSession, saveSession } from '@/lib/session';
import { tokenFromHash } from '@/lib/storage';
import { Button } from '@/components/ui';
import { AuthShell, Field, FormError, inputClass } from './auth-shell';

type State =
  | { kind: 'loading' }
  | { kind: 'invalid' }
  | { kind: 'ready'; token: string; preview: InvitePreview };

/**
 * Accepting an invite link. New people create their account right here (registration through the
 * invite both creates the account and joins the workspace); people with an account sign in first.
 */
export function InviteAccept() {
  const router = useRouter();
  const [state, setState] = useState<State>({ kind: 'loading' });

  useEffect(() => {
    const token = tokenFromHash(window.location.hash, ['rbi_']);
    if (!token) {
      setState({ kind: 'invalid' });
      return;
    }
    window.history.replaceState(null, '', window.location.pathname);
    invites
      .preview(token)
      .then((preview) => setState({ kind: 'ready', token, preview }))
      .catch(() => setState({ kind: 'invalid' }));
  }, []);

  if (state.kind === 'loading') {
    return (
      <AuthShell title="Invitation">
        <p className="mt-6 text-sm text-fg-muted">Checking the link…</p>
      </AuthShell>
    );
  }
  if (state.kind === 'invalid') {
    return (
      <AuthShell title="Invitation">
        <p className="mt-6 rounded-md bg-danger-soft px-3 py-2 text-[13px] text-danger">
          This invitation link is invalid or has already been used. Ask for a fresh one.
        </p>
      </AuthShell>
    );
  }
  const done = (id: string) => router.push(id ? `/workspaces/${id}` : '/workspaces');
  return <InviteChoices token={state.token} preview={state.preview} onDone={done} />;
}

function InviteChoices({
  token,
  preview,
  onDone,
}: {
  token: string;
  preview: InvitePreview;
  onDone: (workspaceId: string) => void;
}) {
  const [mode, setMode] = useState<'choose' | 'create' | 'signin'>('choose');
  const session = typeof window !== 'undefined' ? getSession() : null;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function acceptWithSession() {
    if (!session) return;
    setBusy(true);
    setError(null);
    try {
      const workspace = await invites.accept(session.token, token);
      onDone(workspace.id);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Something went wrong.');
      setBusy(false);
    }
  }

  if (session) {
    return (
      <AuthShell title={`Join ${preview.workspaceName}`}>
        <p className="mt-2 text-[13px] text-fg-muted">
          You were invited as a <strong>{preview.role}</strong>
          {preview.inviterName ? ` by ${preview.inviterName}` : ''}.
        </p>
        <div className="mt-6 flex flex-col gap-3">
          <Button variant="primary" size="lg" loading={busy} onClick={acceptWithSession}>
            Accept as {session.user.email}
          </Button>
          <FormError message={error} />
        </div>
      </AuthShell>
    );
  }

  return (
    <AuthShell title={`Join ${preview.workspaceName}`}>
      <p className="mt-2 text-[13px] text-fg-muted">
        You were invited as a <strong>{preview.role}</strong>
        {preview.inviterName ? ` by ${preview.inviterName}` : ''}.
      </p>
      {mode === 'choose' && (
        <div className="mt-6 flex flex-col gap-2">
          <Button variant="primary" size="lg" onClick={() => setMode('create')}>
            Create your account
          </Button>
          <Button variant="secondary" size="lg" onClick={() => setMode('signin')}>
            I already have one
          </Button>
        </div>
      )}
      {mode === 'create' && (
        <CreateWithInvite token={token} emailHint={preview.email} onDone={onDone} />
      )}
      {mode === 'signin' && <SignInThenAccept token={token} onDone={onDone} />}
    </AuthShell>
  );
}

function CreateWithInvite({
  token,
  emailHint,
  onDone,
}: {
  token: string;
  emailHint: string | null;
  onDone: (workspaceId: string) => void;
}) {
  const [name, setName] = useState('');
  const [email, setEmail] = useState(emailHint ?? '');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const signedIn = await auth.register({ email, name, password, inviteToken: token });
      saveSession(signedIn);
      // The workspace id is not in the sign-in response; the list lands on the workspace.
      onDone('');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Something went wrong.');
      setBusy(false);
    }
  }

  return (
    <form onSubmit={onSubmit} className="mt-6 flex flex-col gap-3">
      <Field label="Name">
        <input
          required
          value={name}
          onChange={(e) => setName(e.target.value)}
          className={inputClass}
        />
      </Field>
      <Field label="Email">
        <input
          type="email"
          required
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          className={inputClass}
        />
      </Field>
      <Field label="Password">
        <input
          type="password"
          required
          autoComplete="new-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          className={inputClass}
        />
      </Field>
      <Button type="submit" variant="primary" size="lg" loading={busy} className="mt-1 w-full">
        Create account and join
      </Button>
      <FormError message={error} />
    </form>
  );
}

function SignInThenAccept({
  token,
  onDone,
}: {
  token: string;
  onDone: (workspaceId: string) => void;
}) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const signedIn = await auth.login(email, password);
      saveSession(signedIn);
      const workspace = await invites.accept(signedIn.token, token);
      onDone(workspace.id);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Something went wrong.');
      setBusy(false);
    }
  }

  return (
    <form onSubmit={onSubmit} className="mt-6 flex flex-col gap-3">
      <Field label="Email">
        <input
          type="email"
          required
          autoComplete="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          className={inputClass}
        />
      </Field>
      <Field label="Password">
        <input
          type="password"
          required
          autoComplete="current-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          className={inputClass}
        />
      </Field>
      <Button type="submit" variant="primary" size="lg" loading={busy} className="mt-1 w-full">
        Sign in and join
      </Button>
      <FormError message={error} />
    </form>
  );
}
