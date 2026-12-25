import { AlertTriangle, Clock, KeyRound, SearchX, Trash2 } from 'lucide-react';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { Logo, ThemeToggle } from '../ui';

export function FullPageState({
  icon,
  title,
  children,
}: {
  icon: ReactNode;
  title: string;
  children: ReactNode;
}) {
  return (
    <div className="flex min-h-full flex-col">
      <header className="flex h-12 items-center justify-between border-b border-line bg-surface px-4 sm:px-6">
        <Link href="/" aria-label="RequestBin home">
          <Logo />
        </Link>
        <ThemeToggle />
      </header>
      <main className="grid flex-1 place-items-center px-4 py-12">
        <div role="status" className="max-w-sm text-center">
          <div className="mx-auto mb-4 grid size-11 place-items-center rounded-full bg-surface-3 text-fg-muted">
            {icon}
          </div>
          <h1 className="text-lg font-semibold">{title}</h1>
          <div className="mt-1.5 text-[13px] leading-relaxed text-fg-muted">{children}</div>
        </div>
      </main>
    </div>
  );
}

export const HomeLink = ({ children = 'Create a new bin' }: { children?: ReactNode }) => (
  <Link
    href="/"
    className="mt-5 inline-flex h-9 items-center rounded-md bg-accent px-4 text-[13px] font-medium text-accent-fg hover:bg-accent-hover"
  >
    {children}
  </Link>
);

export const ExpiredState = () => (
  <FullPageState icon={<Clock className="size-5" aria-hidden />} title="This bin has expired">
    <p>
      Bins and the requests captured in them are deleted automatically when they expire. New
      requests sent to its URL are rejected.
    </p>
    <HomeLink />
  </FullPageState>
);

export const DeletedState = () => (
  <FullPageState icon={<Trash2 className="size-5" aria-hidden />} title="This bin was deleted">
    <p>The bin and everything captured in it have been removed.</p>
    <HomeLink />
  </FullPageState>
);

export const UnauthorizedState = ({ reason }: { reason: 'missing' | 'invalid' }) => (
  <FullPageState icon={<KeyRound className="size-5" aria-hidden />} title="Access link required">
    <p>
      {reason === 'missing'
        ? 'This browser does not have access to this bin. Open the dashboard link that was created together with the bin; it contains the access token.'
        : 'The access token for this bin is missing or no longer valid, or the bin does not exist.'}
    </p>
    <HomeLink />
  </FullPageState>
);

export const NotFoundState = () => (
  <FullPageState icon={<SearchX className="size-5" aria-hidden />} title="Page not found">
    <p>The page you are looking for does not exist.</p>
    <HomeLink>Go home</HomeLink>
  </FullPageState>
);

export function ErrorState({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <FullPageState
      icon={<AlertTriangle className="size-5" aria-hidden />}
      title="Could not load this bin"
    >
      <p>{message}</p>
      <button
        onClick={onRetry}
        className="mt-5 inline-flex h-9 cursor-pointer items-center rounded-md border border-line-strong bg-surface px-4 text-[13px] font-medium hover:bg-surface-2"
      >
        Try again
      </button>
    </FullPageState>
  );
}
