'use client';

import type { SearchHit } from '@requestbin/shared';
import { useEffect, useState } from 'react';
import { api } from '@/lib/api';

export const MIN_SEARCH_LENGTH = 2;
const DEBOUNCE_MS = 300;

export interface SearchState {
  status: 'idle' | 'loading' | 'ready' | 'error';
  hits: ReadonlyMap<string, SearchHit>;
  truncated: boolean;
}

const IDLE: SearchState = { status: 'idle', hits: new Map(), truncated: false };

type Settled = { query: string; state: SearchState };

/**
 * Searches the bin's headers and bodies on the server once typing pauses. `version` changes when
 * the request list does, so new captures are searched too. Results of an older query are never shown.
 */
export function useRequestSearch(
  binId: string,
  token: string | null,
  rawQuery: string,
  version: string,
): SearchState {
  const query = rawQuery.trim();
  const active = token !== null && query.length >= MIN_SEARCH_LENGTH;
  const [settled, setSettled] = useState<Settled | null>(null);

  useEffect(() => {
    if (!active) return;
    let cancelled = false;
    const timer = setTimeout(() => {
      api.searchRequests(binId, token, query).then(
        (res) => {
          if (cancelled) return;
          setSettled({
            query,
            state: {
              status: 'ready',
              hits: new Map(res.items.map((h) => [h.id, h])),
              truncated: res.truncated,
            },
          });
        },
        () => {
          if (!cancelled) setSettled({ query, state: { ...IDLE, status: 'error' } });
        },
      );
    }, DEBOUNCE_MS);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [active, binId, token, query, version]);

  if (!active) return IDLE;
  if (settled?.query === query) return settled.state;
  return { ...IDLE, status: 'loading' };
}
