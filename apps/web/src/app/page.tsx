import { AccountNav } from '@/components/auth/account-nav';
import { CreateBin } from '@/components/create-bin';
import { Logo, ThemeToggle } from '@/components/ui';

export default function HomePage() {
  return (
    <div className="flex min-h-full flex-col">
      <header className="flex h-12 items-center justify-between border-b border-line bg-surface px-4 sm:px-6">
        <Logo />
        <div className="flex items-center gap-2">
          <AccountNav />
          <ThemeToggle />
        </div>
      </header>
      <main className="mx-auto flex w-full max-w-xl flex-1 flex-col justify-center px-4 py-12">
        <h1 className="text-balance text-3xl font-semibold tracking-tight sm:text-4xl">
          Inspect HTTP requests and webhooks in seconds.
        </h1>
        <p className="mt-3 text-pretty text-[15px] text-fg-muted">
          Create a temporary endpoint, send a request, and see exactly what arrived: method, query,
          headers and body.
        </p>
        <CreateBin />
        <p className="mt-10 border-t border-line pt-4 text-xs leading-relaxed text-fg-subtle">
          Captured requests may contain secrets or personal data. Bins and everything captured in
          them are deleted automatically when they expire, or immediately when you delete them.
          Sensitive headers are masked in the dashboard by default.
        </p>
      </main>
    </div>
  );
}
