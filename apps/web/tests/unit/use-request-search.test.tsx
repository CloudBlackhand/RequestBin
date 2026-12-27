// @vitest-environment jsdom
import type { SearchHit } from '@requestbin/shared';
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useRequestSearch } from '@/components/dashboard/use-request-search';
import { api, ApiError } from '@/lib/api';

vi.mock('@/lib/api', async () => ({
  ...(await vi.importActual<Record<string, unknown>>('@/lib/api')),
  api: { searchRequests: vi.fn() },
}));

const hit = (id: string, matches: SearchHit['matches'] = ['body']): SearchHit => ({
  id,
  method: 'POST',
  path: '/b/bin_x',
  contentType: null,
  sizeBytes: 1,
  receivedAt: '2026-01-01T00:00:00.000Z',
  matches,
});

const flush = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

beforeEach(() => {
  vi.useFakeTimers();
  vi.mocked(api.searchRequests).mockReset();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const render = (query: string, version = 'v1') =>
  renderHook((p: { q: string; v: string }) => useRequestSearch('bin_x', 'tok', p.q, p.v), {
    initialProps: { q: query, v: version },
  });

describe('useRequestSearch', () => {
  it('does nothing for a short query', async () => {
    const { result } = render('a');
    await flush(1000);
    expect(api.searchRequests).not.toHaveBeenCalled();
    expect(result.current.status).toBe('idle');
  });

  it('waits for typing to pause and then searches once', async () => {
    vi.mocked(api.searchRequests).mockResolvedValue({ items: [hit('r1')], truncated: false });
    const { result, rerender } = render('ab');
    await flush(100);
    rerender({ q: 'abc', v: 'v1' });
    await flush(100);
    expect(api.searchRequests).not.toHaveBeenCalled();
    await flush(400);
    expect(api.searchRequests).toHaveBeenCalledTimes(1);
    expect(api.searchRequests).toHaveBeenCalledWith('bin_x', 'tok', 'abc');
    expect(result.current.status).toBe('ready');
    expect(result.current.hits.get('r1')?.matches).toEqual(['body']);
  });

  it('searches again when the bin changes under it', async () => {
    vi.mocked(api.searchRequests).mockResolvedValue({ items: [], truncated: false });
    const { rerender } = render('abc');
    await flush(500);
    rerender({ q: 'abc', v: 'v2' });
    await flush(500);
    expect(api.searchRequests).toHaveBeenCalledTimes(2);
  });

  it('never shows results of an older query', async () => {
    let resolveFirst!: (v: { items: SearchHit[]; truncated: boolean }) => void;
    vi.mocked(api.searchRequests)
      .mockReturnValueOnce(new Promise((r) => (resolveFirst = r)))
      .mockResolvedValueOnce({ items: [hit('new')], truncated: false });
    const { result, rerender } = render('first');
    await flush(400);
    rerender({ q: 'second', v: 'v1' });
    await flush(400);
    await act(async () => resolveFirst({ items: [hit('old')], truncated: false }));
    expect([...result.current.hits.keys()]).toEqual(['new']);
  });

  it('reports failure and keeps the filter usable', async () => {
    vi.mocked(api.searchRequests).mockRejectedValue(new ApiError(500, 'INTERNAL', 'boom'));
    const { result } = render('abc');
    await flush(500);
    expect(result.current.status).toBe('error');
    expect(result.current.hits.size).toBe(0);
  });

  it('flags truncated results and clears when the query is emptied', async () => {
    vi.mocked(api.searchRequests).mockResolvedValue({ items: [hit('r1')], truncated: true });
    const { result, rerender } = render('abc');
    await flush(500);
    expect(result.current.truncated).toBe(true);
    rerender({ q: '', v: 'v1' });
    await flush(10);
    expect(result.current.status).toBe('idle');
    expect(result.current.hits.size).toBe(0);
  });
});
