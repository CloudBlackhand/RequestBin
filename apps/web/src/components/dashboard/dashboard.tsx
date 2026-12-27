'use client';

import { ArrowLeft, Clock, Inbox, Plus, Radio } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { sampleCurl } from '@/lib/curl';
import { formatRemaining } from '@/lib/format';
import { ConfirmDialog, CopyButton, Logo, Skeleton, ThemeToggle } from '../ui';
import { CompareView } from './compare-view';
import { EndpointBar } from './endpoint-bar';
import { RequestDetail } from './request-detail';
import { ExportDialog } from './export-dialog';
import { ShareDialog } from './share-dialog';
import { ReplayDialog } from './replay-dialog';
import { ResponseDialog } from './response-dialog';
import { RequestList } from './request-list';
import { DeletedState, ErrorState, ExpiredState, FullPageState, UnauthorizedState } from './states';
import { useBinDashboard, type Connection } from './use-bin-dashboard';
import { useRequestDetail } from './use-request-detail';
import { useRequestSearch } from './use-request-search';
import { Spinner } from '../ui';

function useNow(intervalMs: number): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(id);
  }, [intervalMs]);
  return now;
}

function StatusPill({ connection, paused }: { connection: Connection; paused: boolean }) {
  const state = paused
    ? { label: 'Paused', dot: 'bg-fg-subtle', text: 'text-fg-muted' }
    : connection === 'live'
      ? { label: 'Live', dot: 'bg-success rb-pulse', text: 'text-success' }
      : {
          label: connection === 'connecting' ? 'Connecting' : 'Reconnecting',
          dot: 'bg-warn',
          text: 'text-warn',
        };
  return (
    <span
      role="status"
      className={`inline-flex items-center gap-1.5 rounded-full bg-surface-3 px-2 py-0.5 text-xs font-medium ${state.text}`}
    >
      <span className={`size-1.5 rounded-full ${state.dot}`} aria-hidden />
      {state.label}
    </span>
  );
}

function ExpiryBadge({ expiresAt }: { expiresAt: string }) {
  const now = useNow(15_000);
  const remaining = formatRemaining(expiresAt, now);
  const soon = Date.parse(expiresAt) - now < 5 * 60_000;
  return (
    <span
      className={`hidden items-center gap-1 text-xs sm:inline-flex ${soon ? 'text-warn' : 'text-fg-muted'}`}
      title={`Expires ${new Date(expiresAt).toLocaleString()}`}
    >
      <Clock className="size-3.5" aria-hidden />
      {remaining ? `Expires in ${remaining}` : 'Expired'}
    </span>
  );
}

function EmptyDetail({ captureUrl, connection }: { captureUrl: string; connection: Connection }) {
  return (
    <div className="mx-auto flex max-w-xl flex-col items-center py-10 text-center">
      <div className="relative mb-4 grid size-12 place-items-center rounded-full bg-accent-soft text-accent">
        <Radio className="size-5" aria-hidden />
      </div>
      <h2 className="text-lg font-semibold">Waiting for the first request</h2>
      <p className="mt-1 text-[13px] text-fg-muted">
        {connection === 'live'
          ? 'Listening now. Requests show up here the moment they arrive.'
          : 'Connecting to the live stream…'}
      </p>
      <div className="mt-6 w-full text-left">
        <div className="mb-1.5 flex items-center justify-between">
          <span className="text-xs font-medium text-fg-muted">Try it from your terminal</span>
          <CopyButton text={sampleCurl(captureUrl)} label="Copy" />
        </div>
        <pre className="overflow-x-auto rounded-lg bg-code-bg p-3.5 font-mono text-[12.5px] leading-relaxed text-code-fg">
          {sampleCurl(captureUrl)}
        </pre>
      </div>
    </div>
  );
}

export function Dashboard({ binId }: { binId: string }) {
  const router = useRouter();
  const [paused, setPaused] = useState(false);
  const [search, setSearch] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [reveal, setReveal] = useState(false);

  // Deep links (?request=req_…) preselect a request — search results in a workspace point here.
  useEffect(() => {
    const preselect = new URLSearchParams(window.location.search).get('request');
    if (preselect && /^req_[A-Za-z0-9_-]+$/.test(preselect)) setSelectedId(preselect);
  }, []);
  const [detailRetry, setDetailRetry] = useState(0);
  const [confirm, setConfirm] = useState<'clear' | 'delete' | null>(null);
  const [responseOpen, setResponseOpen] = useState(false);
  const [replayOpen, setReplayOpen] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  // `picking`: A is chosen, waiting for B. `viewing`: both chosen.
  const [compare, setCompare] = useState<
    { step: 'picking'; a: string } | { step: 'viewing'; a: string; b: string } | null
  >(null);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  const d = useBinDashboard(binId, paused);
  const detail = useRequestDetail(binId, d.token, selectedId, reveal, detailRetry);

  const searchResults = useRequestSearch(
    binId,
    d.token,
    search,
    `${d.items.length}:${d.items[0]?.id ?? ''}`,
  );

  useEffect(() => setReveal(false), [selectedId]);

  useEffect(() => {
    if (compare?.step !== 'picking') return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setCompare(null);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [compare?.step]);

  useEffect(() => {
    if (compare && d.phase.kind === 'ready' && d.items.length === 0) setCompare(null);
  }, [compare, d.items.length, d.phase.kind]);

  useEffect(() => {
    if (
      selectedId === null &&
      d.items.length > 0 &&
      window.matchMedia('(min-width: 1024px)').matches
    ) {
      setSelectedId(d.items[0]!.id);
    }
  }, [selectedId, d.items]);

  useEffect(() => {
    if (selectedId && d.phase.kind === 'ready' && d.items.length === 0) setSelectedId(null);
  }, [selectedId, d.items.length, d.phase.kind]);

  if (d.phase.kind === 'expired') return <ExpiredState />;
  if (d.phase.kind === 'deleted') return <DeletedState />;
  if (d.phase.kind === 'unauthorized') return <UnauthorizedState reason={d.phase.reason} />;
  if (d.phase.kind === 'error') return <ErrorState message={d.phase.message} onRetry={d.retry} />;
  if (d.phase.kind === 'loading' && !d.bin) {
    return (
      <FullPageState icon={<Spinner className="size-5" />} title="Loading bin">
        <p>Fetching your requests…</p>
      </FullPageState>
    );
  }

  const bin = d.bin!;
  // Anonymous bins share full access through the management-token link. Workspace bins
  // must not: the fragment would carry the sign-in session of whoever copies it.
  const accessLink =
    bin.workspaceId === null
      ? `${window.location.origin}/dashboard/${bin.id}#token=${d.token}`
      : null;
  const loading = d.phase.kind === 'loading';

  function selectRequest(id: string) {
    if (compare?.step === 'picking' && id !== compare.a) {
      setCompare({ step: 'viewing', a: compare.a, b: id });
      return;
    }
    if (compare?.step === 'picking') return;
    setCompare(null);
    setSelectedId(id);
  }

  async function runAction(kind: 'clear' | 'delete') {
    setBusy(true);
    setActionError(null);
    try {
      if (kind === 'clear') {
        await d.clear();
        setSelectedId(null);
        setCompare(null);
      } else {
        await d.remove();
        router.push('/');
        return;
      }
      setConfirm(null);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Action failed.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex h-dvh flex-col">
      <header className="flex h-12 shrink-0 items-center gap-3 border-b border-line bg-surface px-4 sm:px-6">
        <Link href="/" aria-label="RequestBin home" className="shrink-0">
          <Logo />
        </Link>
        <span className="text-fg-subtle" aria-hidden>
          /
        </span>
        <h1 className="min-w-0 truncate text-sm font-medium">{bin.name ?? 'Untitled bin'}</h1>
        <StatusPill connection={d.connection} paused={paused} />
        <div className="ml-auto flex items-center gap-3">
          <ExpiryBadge expiresAt={bin.expiresAt} />
          <Link
            href="/"
            className="inline-flex h-7 items-center gap-1 rounded-md border border-line-strong bg-surface px-2.5 text-xs font-medium hover:bg-surface-2"
          >
            <Plus className="size-3.5" aria-hidden /> New
          </Link>
          <ThemeToggle />
        </div>
      </header>

      <EndpointBar
        captureUrl={bin.captureUrl}
        accessLink={accessLink}
        requestCount={d.items.length}
        response={bin.response}
        onEditResponse={() => setResponseOpen(true)}
        onExport={() => setExportOpen(true)}
        onShare={() => setShareOpen(true)}
        onClear={() => setConfirm('clear')}
        onDelete={() => setConfirm('delete')}
      />

      <div className="flex min-h-0 flex-1">
        <aside
          className={`${selectedId && compare?.step !== 'picking' ? 'hidden lg:flex' : 'flex'} w-full min-w-0 flex-col border-r border-line bg-surface lg:w-[22rem] lg:shrink-0`}
        >
          <RequestList
            items={d.items}
            loading={loading}
            selectedId={selectedId}
            onSelect={selectRequest}
            picking={compare?.step === 'picking'}
            compareLabels={compare?.step === 'viewing' ? { a: compare.a, b: compare.b } : undefined}
            onCancelPicking={() => setCompare(null)}
            paused={paused}
            onPausedChange={setPaused}
            pendingCount={d.pending.length}
            search={search}
            onSearchChange={setSearch}
            fresh={d.fresh}
            hasMore={d.nextCursor !== null}
            loadingMore={d.loadingMore}
            onLoadMore={d.loadMore}
            searchResults={searchResults}
          />
        </aside>

        <main
          className={`${selectedId && compare?.step !== 'picking' ? 'block' : 'hidden lg:block'} min-w-0 flex-1 overflow-y-auto bg-canvas`}
        >
          <div className="mx-auto max-w-4xl p-4 sm:p-6">
            {selectedId ? (
              <>
                <button
                  onClick={() => {
                    setSelectedId(null);
                    setCompare(null);
                  }}
                  className="mb-3 inline-flex cursor-pointer items-center gap-1 text-[13px] font-medium text-fg-muted hover:text-fg lg:hidden"
                >
                  <ArrowLeft className="size-4" aria-hidden /> All requests
                </button>
                {compare?.step === 'viewing' ? (
                  <CompareView
                    key={`${compare.a}:${compare.b}`}
                    binId={bin.id}
                    token={d.token}
                    aId={compare.a}
                    bId={compare.b}
                    onSwap={() => {
                      setSelectedId(compare.b);
                      setCompare({ step: 'viewing', a: compare.b, b: compare.a });
                    }}
                    onClose={() => setCompare(null)}
                  />
                ) : (
                  <RequestDetail
                    state={detail}
                    captureUrl={bin.captureUrl}
                    reveal={reveal}
                    onToggleReveal={() => setReveal((v) => !v)}
                    onRetry={() => setDetailRetry((n) => n + 1)}
                    onCompare={() => setCompare({ step: 'picking', a: selectedId })}
                    onReplay={() => setReplayOpen(true)}
                  />
                )}
              </>
            ) : loading ? (
              <Skeleton className="h-40" />
            ) : d.items.length === 0 ? (
              <EmptyDetail captureUrl={bin.captureUrl} connection={d.connection} />
            ) : (
              <div className="grid place-items-center py-24 text-center text-fg-muted">
                <Inbox className="mb-2 size-6" aria-hidden />
                <p className="text-[13px]">Select a request to inspect it.</p>
              </div>
            )}
          </div>
        </main>
      </div>

      <ConfirmDialog
        open={confirm === 'clear'}
        title="Clear all requests?"
        description="Every captured request in this bin will be permanently removed. The bin and its URL keep working."
        confirmLabel="Clear requests"
        busy={busy}
        onCancel={() => setConfirm(null)}
        onConfirm={() => runAction('clear')}
      />
      <ConfirmDialog
        open={confirm === 'delete'}
        title="Delete this bin?"
        description="The bin and all captured requests are permanently removed, and its URL stops accepting requests."
        confirmLabel="Delete bin"
        busy={busy}
        onCancel={() => setConfirm(null)}
        onConfirm={() => runAction('delete')}
      />
      {shareOpen && d.token && (
        <ShareDialog binId={bin.id} token={d.token} onClose={() => setShareOpen(false)} />
      )}
      {exportOpen && d.token && (
        <ExportDialog
          binId={bin.id}
          token={d.token}
          captureUrl={bin.captureUrl}
          onClose={() => setExportOpen(false)}
        />
      )}
      {replayOpen && detail.status === 'ready' && (
        <ReplayDialog
          detail={detail.detail}
          captureUrl={bin.captureUrl}
          onClose={() => setReplayOpen(false)}
        />
      )}
      {responseOpen && (
        <ResponseDialog
          open
          current={bin.response}
          onSave={d.saveResponse}
          onReset={d.resetResponse}
          onClose={() => setResponseOpen(false)}
        />
      )}
      {actionError && (
        <div
          role="alert"
          className="fixed right-4 bottom-4 z-50 rounded-lg bg-danger px-4 py-2.5 text-[13px] text-white shadow-pop"
        >
          {actionError}
          <button className="ml-3 cursor-pointer underline" onClick={() => setActionError(null)}>
            Dismiss
          </button>
        </div>
      )}
    </div>
  );
}
