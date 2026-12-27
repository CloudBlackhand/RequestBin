'use client';

import { ArrowRight, Clock } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useEffect, useState, type FormEvent } from 'react';
import { api, ApiError, auth } from '@/lib/api';
import { getSession } from '@/lib/session';
import { formatRemaining } from '@/lib/format';
import { listStoredBins, saveBin, type StoredBin } from '@/lib/storage';
import { Button } from './ui';

const TTL_OPTIONS = [
  { label: '1 hour', seconds: 3600 },
  { label: '24 hours', seconds: 86_400 },
  { label: '7 days', seconds: 604_800 },
];

export function CreateBin() {
  const router = useRouter();
  const [name, setName] = useState('');
  const [ttl, setTtl] = useState(86_400);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [recent, setRecent] = useState<StoredBin[]>([]);
  const [needsSignIn, setNeedsSignIn] = useState(false);

  useEffect(() => {
    setRecent(listStoredBins());
    auth
      .config()
      .then((c) => setNeedsSignIn(c.mode === 'required' && !getSession()))
      .catch(() => {});
  }, []);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const session = getSession();
      const bin = await api.createBin(
        {
          ttlSeconds: ttl,
          ...(name.trim() && { name: name.trim() }),
        },
        session?.token,
      );
      // Anonymous bins return a management token to keep; workspace bins are opened
      // through the session instead, and there is nothing to store locally.
      if (bin.managementToken) {
        saveBin({
          id: bin.id,
          token: bin.managementToken,
          name: bin.name,
          captureUrl: bin.captureUrl,
          createdAt: bin.createdAt,
          expiresAt: bin.expiresAt,
        });
      }
      router.push(`/dashboard/${bin.id}`);
    } catch (err) {
      setError(
        err instanceof ApiError && err.status === 0
          ? 'Could not reach the API. Is it running?'
          : err instanceof Error
            ? err.message
            : 'Something went wrong.',
      );
      setBusy(false);
    }
  }

  if (needsSignIn) {
    return (
      <div className="mt-8 rounded-xl border border-line bg-surface p-5 text-center shadow-card">
        <p className="text-sm text-fg-muted">This install requires an account to create bins.</p>
        <a
          href="/login"
          className="mt-3 inline-flex h-9 items-center rounded-md bg-accent px-4 text-sm font-medium text-accent-fg hover:bg-accent-hover"
        >
          Sign in
        </a>
      </div>
    );
  }

  return (
    <>
      <form
        onSubmit={onSubmit}
        className="mt-8 rounded-xl border border-line bg-surface p-4 shadow-card sm:p-5"
      >
        <div className="grid gap-3 sm:grid-cols-[1fr_auto]">
          <label className="block">
            <span className="mb-1 block text-xs font-medium text-fg-muted">Name (optional)</span>
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              maxLength={100}
              placeholder="Payment webhook test"
              className="h-9 w-full rounded-md border border-line-strong bg-surface px-3 text-sm placeholder:text-fg-subtle focus:border-accent focus:outline-none"
            />
          </label>
          <label className="block">
            <span className="mb-1 block text-xs font-medium text-fg-muted">Expires after</span>
            <select
              value={ttl}
              onChange={(e) => setTtl(Number(e.target.value))}
              className="h-9 w-full rounded-md border border-line-strong bg-surface px-2.5 text-sm focus:border-accent focus:outline-none sm:w-32"
            >
              {TTL_OPTIONS.map((o) => (
                <option key={o.seconds} value={o.seconds}>
                  {o.label}
                </option>
              ))}
            </select>
          </label>
        </div>
        <Button type="submit" variant="primary" size="lg" loading={busy} className="mt-4 w-full">
          Create a bin
          {!busy && <ArrowRight className="size-4" aria-hidden />}
        </Button>
        {error && (
          <p
            role="alert"
            className="mt-3 rounded-md bg-danger-soft px-3 py-2 text-[13px] text-danger"
          >
            {error}
          </p>
        )}
      </form>

      {recent.length > 0 && (
        <section className="mt-8" aria-labelledby="recent-heading">
          <h2
            id="recent-heading"
            className="mb-2 text-xs font-medium tracking-wide text-fg-subtle uppercase"
          >
            Your recent bins
          </h2>
          <ul className="divide-y divide-line overflow-hidden rounded-lg border border-line bg-surface">
            {recent.map((b) => (
              <li key={b.id}>
                <a
                  href={`/dashboard/${b.id}`}
                  className="flex items-center justify-between gap-3 px-3 py-2.5 hover:bg-surface-2"
                >
                  <span className="min-w-0">
                    <span className="block truncate text-sm font-medium">
                      {b.name ?? 'Untitled bin'}
                    </span>
                    <span className="block truncate font-mono text-xs text-fg-subtle">{b.id}</span>
                  </span>
                  <span className="inline-flex shrink-0 items-center gap-1 text-xs text-fg-muted">
                    <Clock className="size-3" aria-hidden />
                    {formatRemaining(b.expiresAt) ?? 'expired'}
                  </span>
                </a>
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}
