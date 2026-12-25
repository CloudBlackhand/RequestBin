'use client';

import type { CapturedRequestDetail } from '@requestbin/shared';
import { useEffect, useState } from 'react';
import { api, ApiError } from '@/lib/api';

export type DetailState =
  | { status: 'idle' }
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'ready'; detail: CapturedRequestDetail };

export function useRequestDetail(
  binId: string,
  token: string | null,
  requestId: string | null,
  reveal: boolean,
  retryKey = 0,
): DetailState {
  const [state, setState] = useState<DetailState>({ status: 'idle' });

  useEffect(() => {
    if (!token || !requestId) {
      setState({ status: 'idle' });
      return;
    }
    let cancelled = false;
    setState((s) =>
      s.status === 'ready' && s.detail.id === requestId ? s : { status: 'loading' },
    );
    api
      .getRequest(binId, requestId, token, !reveal)
      .then((detail) => !cancelled && setState({ status: 'ready', detail }))
      .catch((err: unknown) => {
        if (cancelled) return;
        const gone = err instanceof ApiError && err.status === 404;
        setState({
          status: 'error',
          message: gone
            ? 'This request is no longer available. It may have been cleared or rotated out.'
            : err instanceof Error
              ? err.message
              : 'Could not load the request.',
        });
      });
    return () => {
      cancelled = true;
    };
  }, [binId, token, requestId, reveal, retryKey]);

  return state;
}
