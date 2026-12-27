'use client';

import type {
  BinMetadata,
  BinResponse,
  BinResponseInput,
  RequestSummary,
} from '@requestbin/shared';
import { useCallback, useEffect, useRef, useState } from 'react';
import { api, ApiError } from '@/lib/api';
import { mergeSummaries, reconcileSummaries } from '@/lib/format';
import { readBinStream, StreamError, type StreamEvent } from '@/lib/sse';
import { getSession } from '@/lib/session';
import { forgetBin, getStoredBin, markBinDeleted, saveBin, tokenFromHash } from '@/lib/storage';

export type Phase =
  | { kind: 'loading' }
  | { kind: 'ready' }
  | { kind: 'error'; message: string }
  | { kind: 'unauthorized'; reason: 'missing' | 'invalid' }
  | { kind: 'expired' }
  | { kind: 'deleted' };

export type Connection = 'connecting' | 'live' | 'reconnecting';

/** Tokens received through the URL fragment, kept so effect re-runs still see them after the fragment is stripped. */
const incomingTokens = new Map<string, string>();

/** Statuses that will not fix themselves; anything else (5xx, 429, network) is retried. */
const TERMINAL_STATUSES: ReadonlySet<number> = new Set([401, 404, 410]);

const PAGE_SIZE = 50;
const FRESH_MS = 2000;

function phaseFromError(err: unknown): Phase {
  if (err instanceof ApiError) {
    if (err.status === 401) return { kind: 'unauthorized', reason: 'invalid' };
    if (err.code === 'BIN_EXPIRED') return { kind: 'expired' };
    if (err.code === 'BIN_DELETED') return { kind: 'deleted' };
    return { kind: 'error', message: err.message };
  }
  return { kind: 'error', message: 'Something went wrong.' };
}

export function useBinDashboard(binId: string, paused: boolean) {
  const [token, setToken] = useState<string | null>(null);
  const [phase, setPhase] = useState<Phase>({ kind: 'loading' });
  const [bin, setBin] = useState<BinMetadata | null>(null);
  const [items, setItems] = useState<RequestSummary[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [connection, setConnection] = useState<Connection>('connecting');
  const [pending, setPending] = useState<RequestSummary[]>([]);
  const [fresh, setFresh] = useState<ReadonlySet<string>>(new Set());
  const [loadingMore, setLoadingMore] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const pausedRef = useRef(paused);
  pausedRef.current = paused;
  /** Requests that arrived through the stream while a resync was in flight. */
  const liveIds = useRef<Set<string>>(new Set());

  const markFresh = useCallback((id: string) => {
    setFresh((s) => new Set(s).add(id));
    setTimeout(
      () =>
        setFresh((s) => {
          const next = new Set(s);
          next.delete(id);
          return next;
        }),
      FRESH_MS,
    );
  }, []);

  useEffect(() => {
    function resolve() {
      const fromHash = tokenFromHash(window.location.hash);
      if (fromHash) {
        incomingTokens.set(binId, fromHash);
        window.history.replaceState(null, '', window.location.pathname);
      }
      const stored = getStoredBin(binId);
      if (!fromHash && stored?.gone === 'deleted') {
        setToken(null);
        setPhase({ kind: 'deleted' });
        return;
      }
      if (!fromHash && stored && Date.parse(stored.expiresAt) <= Date.now()) {
        setToken(null);
        setPhase({ kind: 'expired' });
        return;
      }
      // Workspace bins carry no management token: the session is the credential there.
      const resolved = incomingTokens.get(binId) ?? stored?.token ?? getSession()?.token ?? null;
      setToken(resolved);
      if (!resolved) setPhase({ kind: 'unauthorized', reason: 'missing' });
    }
    resolve();
    window.addEventListener('hashchange', resolve);
    return () => window.removeEventListener('hashchange', resolve);
  }, [binId]);

  useEffect(() => {
    if (!token) return;
    const abort = new AbortController();
    let cancelled = false;
    setPhase({ kind: 'loading' });

    async function refresh() {
      liveIds.current = new Set();
      const [meta, page] = await Promise.all([
        api.getBin(binId, token!),
        api.listRequests(binId, token!, { limit: PAGE_SIZE }),
      ]);
      if (cancelled) return;
      setBin(meta);
      const live = liveIds.current;
      setItems((prev) => reconcileSummaries(prev, page.items, page.nextCursor !== null, live));
      setNextCursor((prev) => (prev && page.nextCursor ? prev : page.nextCursor));
      // Only anonymous bins belong in the local list: their management token is the
      // credential. Workspace bins are reached through workspaces, and storing a session
      // token as if it were a bin token would leak the account credential.
      if (meta.workspaceId === null && token!.startsWith('mgt_')) {
        saveBin({
          id: meta.id,
          token: token!,
          name: meta.name,
          captureUrl: meta.captureUrl,
          createdAt: meta.createdAt,
          expiresAt: meta.expiresAt,
        });
      }
      setPhase({ kind: 'ready' });
    }

    /** Once the stream is live, reload from the server so nothing captured before it opened is missed. */
    async function resync() {
      try {
        await refresh();
      } catch (err) {
        if (!cancelled && err instanceof ApiError && TERMINAL_STATUSES.has(err.status)) {
          setPhase(phaseFromError(err));
        }
      }
    }

    function onEvent(event: StreamEvent) {
      switch (event.type) {
        case 'ready':
          setConnection('live');
          void resync();
          break;
        case 'request':
          liveIds.current.add(event.request.id);
          setBin((b) => (b ? { ...b, requestCount: b.requestCount + 1 } : b));
          if (pausedRef.current) setPending((p) => mergeSummaries(p, [event.request]));
          else {
            setItems((prev) => mergeSummaries(prev, [event.request]));
            markFresh(event.request.id);
          }
          break;
        case 'cleared':
          setItems([]);
          setPending([]);
          setNextCursor(null);
          setBin((b) => (b ? { ...b, requestCount: 0 } : b));
          break;
        case 'deleted':
          markBinDeleted(binId);
          setPhase({ kind: 'deleted' });
          break;
        case 'expired':
          setPhase({ kind: 'expired' });
          break;
      }
    }

    async function run() {
      try {
        await refresh();
      } catch (err) {
        if (!cancelled) setPhase(phaseFromError(err));
        return;
      }
      let delay = 1000;
      while (!cancelled) {
        try {
          setConnection((c) => (c === 'live' ? c : 'connecting'));
          await readBinStream(binId, token!, onEvent, abort.signal);
        } catch (err) {
          if (cancelled) return;
          if (err instanceof StreamError && (err.status === 401 || err.status === 410)) {
            if (err.code === 'BIN_DELETED') markBinDeleted(binId);
            setPhase(
              err.status === 401
                ? { kind: 'unauthorized', reason: 'invalid' }
                : err.code === 'BIN_DELETED'
                  ? { kind: 'deleted' }
                  : { kind: 'expired' },
            );
            return;
          }
        }
        if (cancelled) return;
        setConnection('reconnecting');
        await new Promise((r) => setTimeout(r, delay));
        delay = Math.min(delay * 2, 15_000);
        try {
          await refresh();
          delay = 1000;
        } catch (err) {
          if (err instanceof ApiError && TERMINAL_STATUSES.has(err.status)) {
            setPhase(phaseFromError(err));
            return;
          }
        }
      }
    }

    void run();
    return () => {
      cancelled = true;
      abort.abort();
    };
  }, [binId, token, attempt, markFresh]);

  useEffect(() => {
    if (paused) return;
    setPending((p) => {
      if (p.length) setItems((prev) => mergeSummaries(prev, p));
      return [];
    });
  }, [paused]);

  const loadMore = useCallback(async () => {
    if (!token || !nextCursor || loadingMore) return;
    setLoadingMore(true);
    try {
      const page = await api.listRequests(binId, token, { limit: PAGE_SIZE, cursor: nextCursor });
      setItems((prev) => mergeSummaries(prev, page.items));
      setNextCursor(page.nextCursor);
    } finally {
      setLoadingMore(false);
    }
  }, [binId, token, nextCursor, loadingMore]);

  const clear = useCallback(async () => {
    if (!token) return;
    await api.clearRequests(binId, token);
    setItems([]);
    setPending([]);
    setNextCursor(null);
    setBin((b) => (b ? { ...b, requestCount: 0 } : b));
  }, [binId, token]);

  const saveResponse = useCallback(
    async (input: BinResponseInput) => {
      if (!token) return;
      const response = await api.setResponse(binId, token, input);
      setBin((b) => (b ? { ...b, response } : b));
    },
    [binId, token],
  );

  const resetResponse = useCallback(async () => {
    if (!token) return;
    await api.resetResponse(binId, token);
    setBin((b) => (b ? { ...b, response: null as BinResponse | null } : b));
  }, [binId, token]);

  const remove = useCallback(async () => {
    if (!token) return;
    await api.deleteBin(binId, token);
    forgetBin(binId);
  }, [binId, token]);

  return {
    token,
    phase,
    bin,
    items,
    nextCursor,
    connection,
    pending,
    fresh,
    loadingMore,
    loadMore,
    clear,
    saveResponse,
    resetResponse,
    remove,
    retry: () => setAttempt((n) => n + 1),
  };
}
