'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useState, type FormEvent } from 'react';
import { ApiError, auth } from '@/lib/api';
import { saveSession } from '@/lib/session';
import { Button } from '@/components/ui';
import { AuthShell, Field, FormError, inputClass } from './auth-shell';

/** The first account of an install. The API closes registration once it exists. */
export function RegisterForm() {
  const router = useRouter();
  const [open, setOpen] = useState<boolean | null>(null);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    auth
      .config()
      .then((c) => setOpen(c.registrationOpen))
      .catch(() => setOpen(false));
  }, []);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const signedIn = await auth.register({ email, name, password });
      saveSession(signedIn);
      router.push('/workspaces');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Something went wrong.');
      setBusy(false);
    }
  }

  return (
    <AuthShell title="Create the first account">
      {open === false && (
        <p className="mt-6 rounded-md bg-surface-2 px-3 py-2 text-[13px] text-fg-muted">
          Registration is closed on this install: the first account already exists. Join through an
          invitation link instead.
        </p>
      )}
      {open && (
        <>
          <p className="mt-2 text-[13px] text-fg-muted">
            This install has no accounts yet. The first one owns the first workspace.
          </p>
          <form onSubmit={onSubmit} className="mt-6 flex flex-col gap-3">
            <Field label="Name">
              <input
                required
                autoComplete="name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                className={inputClass}
              />
            </Field>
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
                autoComplete="new-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className={inputClass}
              />
            </Field>
            <Button
              type="submit"
              variant="primary"
              size="lg"
              loading={busy}
              className="mt-1 w-full"
            >
              Create account
            </Button>
            <FormError message={error} />
          </form>
        </>
      )}
    </AuthShell>
  );
}
