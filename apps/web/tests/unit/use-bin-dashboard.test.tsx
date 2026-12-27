// @vitest-environment jsdom
import type { StreamEvent } from '@requestbin/shared';
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useBinDashboard } from '@/components/dashboard/use-bin-dashboard';
import { api, ApiError } from '@/lib/api';
import { readBinStream, StreamError } from '@/lib/sse';

vi.mock('@/lib/api', async () => ({
  ...(await vi.importActual<Record<string, unknown>>('@/lib/api')),
  api: { getBin: vi.fn(), listRequests: vi.fn() },
}));
vi.mock('@/lib/sse', async () => ({
  ...(await vi.importActual<Record<string, unknown>>('@/lib/sse')),
  readBinStream: vi.fn(),
}));

const meta = {
  id: 'bin_x',
  name: null,
  captureUrl: 'http://api/b/bin_x',
  workspaceId: null,
  createdAt: '2026-01-01T00:00:00.000Z',
  expiresAt: '2999-01-01T00:00:00.000Z',
  requestCount: 0,
  response: null,
};

const flush = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear();
  window.location.hash = '#token=mgt_test';
  vi.mocked(api.getBin).mockReset().mockResolvedValueOnce(meta);
  vi.mocked(api.listRequests).mockReset().mockResolvedValueOnce({ items: [], nextCursor: null });
  vi.mocked(readBinStream)
    .mockReset()
    .mockResolvedValueOnce(undefined)
    .mockReturnValue(new Promise(() => undefined));
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const req = (id: string) => ({
  id,
  method: 'POST',
  path: '/b/bin_x',
  contentType: null,
  sizeBytes: 1,
  receivedAt: '2026-01-01T00:00:00.000Z',
});

describe('useBinDashboard resync', () => {
  const ids = (items: { id: string }[]) => items.map((i) => i.id);
  type Handler = (event: StreamEvent) => void;

  /** Opens the stream once and hands the test its event handler. */
  function captureStream() {
    const box: { onEvent?: Handler } = {};
    vi.mocked(readBinStream)
      .mockReset()
      .mockImplementation((_bin, _token, onEvent) => {
        box.onEvent = onEvent;
        return new Promise(() => undefined);
      });
    return box;
  }

  it('reloads from the server as soon as the stream is live, picking up what it missed', async () => {
    vi.mocked(api.listRequests)
      .mockReset()
      .mockResolvedValueOnce({ items: [req('req_a')], nextCursor: null })
      .mockResolvedValue({ items: [req('req_c'), req('req_b'), req('req_a')], nextCursor: null });
    vi.mocked(api.getBin).mockReset().mockResolvedValue(meta);
    const stream = captureStream();

    const { result } = renderHook(() => useBinDashboard('bin_x', false));
    await flush(0);
    expect(ids(result.current.items)).toEqual(['req_a']);

    await act(async () => stream.onEvent?.({ type: 'ready' }));
    await flush(0);
    expect(ids(result.current.items)).toEqual(['req_c', 'req_b', 'req_a']);
  });

  it('removes requests the server no longer has after reconnecting', async () => {
    vi.mocked(api.listRequests)
      .mockReset()
      .mockResolvedValueOnce({
        items: [req('req_c'), req('req_b'), req('req_a')],
        nextCursor: null,
      })
      .mockResolvedValue({ items: [], nextCursor: null });
    vi.mocked(api.getBin).mockReset().mockResolvedValue(meta);
    const stream = captureStream();

    const { result } = renderHook(() => useBinDashboard('bin_x', false));
    await flush(0);
    expect(result.current.items).toHaveLength(3);

    await act(async () => stream.onEvent?.({ type: 'ready' }));
    await flush(0);
    expect(result.current.items).toEqual([]);
  });

  it('keeps a request that arrives on the stream while the resync is loading', async () => {
    let finishResync!: (page: { items: ReturnType<typeof req>[]; nextCursor: null }) => void;
    vi.mocked(api.listRequests)
      .mockReset()
      .mockResolvedValueOnce({ items: [], nextCursor: null })
      .mockReturnValueOnce(new Promise((resolve) => (finishResync = resolve)));
    vi.mocked(api.getBin).mockReset().mockResolvedValue(meta);
    const stream = captureStream();

    const { result } = renderHook(() => useBinDashboard('bin_x', false));
    await flush(0);

    await act(async () => stream.onEvent?.({ type: 'ready' }));
    await act(async () => stream.onEvent?.({ type: 'request', request: req('req_live') }));
    await act(async () => finishResync({ items: [], nextCursor: null }));
    await flush(0);
    expect(ids(result.current.items)).toEqual(['req_live']);
  });

  it('shows the expired state when the resync finds the bin gone', async () => {
    vi.mocked(api.listRequests)
      .mockReset()
      .mockResolvedValueOnce({ items: [], nextCursor: null })
      .mockRejectedValue(new ApiError(410, 'BIN_EXPIRED', 'This bin has expired.'));
    vi.mocked(api.getBin)
      .mockReset()
      .mockResolvedValueOnce(meta)
      .mockRejectedValue(new ApiError(410, 'BIN_EXPIRED', 'This bin has expired.'));
    const stream = captureStream();

    const { result } = renderHook(() => useBinDashboard('bin_x', false));
    await flush(0);
    await act(async () => stream.onEvent?.({ type: 'ready' }));
    await flush(0);
    expect(result.current.phase).toEqual({ kind: 'expired' });
  });

  it('ignores a failed resync that may still succeed later', async () => {
    vi.mocked(api.listRequests)
      .mockReset()
      .mockResolvedValueOnce({ items: [req('req_a')], nextCursor: null })
      .mockRejectedValue(new ApiError(503, 'UNKNOWN', 'try later'));
    vi.mocked(api.getBin)
      .mockReset()
      .mockResolvedValueOnce(meta)
      .mockRejectedValue(new ApiError(503, 'UNKNOWN', 'try later'));
    const stream = captureStream();

    const { result } = renderHook(() => useBinDashboard('bin_x', false));
    await flush(0);
    await act(async () => stream.onEvent?.({ type: 'ready' }));
    await flush(0);
    expect(result.current.phase.kind).toBe('ready');
    expect(ids(result.current.items)).toEqual(['req_a']);
  });
});

describe('useBinDashboard reconnection', () => {
  it.each([
    ['server error', 503],
    ['rate limit', 429],
  ])('keeps retrying after a transient %s while reconnecting', async (_name, status) => {
    vi.mocked(api.getBin).mockRejectedValue(new ApiError(status, 'UNKNOWN', 'try later'));
    const { result } = renderHook(() => useBinDashboard('bin_x', false));
    await flush(0);
    expect(result.current.phase.kind).toBe('ready');

    await flush(1100);
    expect(result.current.phase.kind).toBe('ready');
    expect(readBinStream).toHaveBeenCalledTimes(2);
  });

  it('stops and reports when the token is no longer accepted', async () => {
    vi.mocked(api.getBin).mockRejectedValue(new ApiError(401, 'UNAUTHORIZED', 'nope'));
    const { result } = renderHook(() => useBinDashboard('bin_x', false));
    await flush(0);
    await flush(1100);
    expect(result.current.phase).toEqual({ kind: 'unauthorized', reason: 'invalid' });
  });

  it.each([
    ['BIN_DELETED', { kind: 'deleted' }],
    ['BIN_EXPIRED', { kind: 'expired' }],
  ])('tells a %s bin apart when the stream itself is refused with 410', async (code, phase) => {
    vi.mocked(readBinStream).mockReset().mockRejectedValue(new StreamError(410, code));
    vi.mocked(api.getBin).mockReset().mockResolvedValue(meta);
    vi.mocked(api.listRequests).mockReset().mockResolvedValue({ items: [], nextCursor: null });
    const { result } = renderHook(() => useBinDashboard('bin_x', false));
    await flush(0);
    expect(result.current.phase).toEqual(phase);
  });

  it('remembers a deleted bin so a reload keeps saying so', async () => {
    vi.mocked(readBinStream).mockReset().mockRejectedValue(new StreamError(410, 'BIN_DELETED'));
    vi.mocked(api.getBin).mockReset().mockResolvedValue(meta);
    vi.mocked(api.listRequests).mockReset().mockResolvedValue({ items: [], nextCursor: null });
    renderHook(() => useBinDashboard('bin_x', false));
    await flush(0);
    expect(JSON.parse(localStorage.getItem('requestbin:bins') ?? '[]')[0]).toMatchObject({
      id: 'bin_x',
      gone: 'deleted',
    });
  });

  it('stops and reports when the bin has expired', async () => {
    vi.mocked(api.getBin).mockRejectedValue(new ApiError(410, 'BIN_EXPIRED', 'gone'));
    const { result } = renderHook(() => useBinDashboard('bin_x', false));
    await flush(0);
    await flush(1100);
    expect(result.current.phase).toEqual({ kind: 'expired' });
  });
});
