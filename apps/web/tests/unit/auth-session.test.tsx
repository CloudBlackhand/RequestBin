// @vitest-environment jsdom
import { cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useBinDashboard } from '@/components/dashboard/use-bin-dashboard';
import { api } from '@/lib/api';
import { readBinStream } from '@/lib/sse';
import { clearSession, getSession, saveSession } from '@/lib/session';
import { tokenFromHash } from '@/lib/storage';

vi.mock('@/lib/api', async () => ({
  ...(await vi.importActual<Record<string, unknown>>('@/lib/api')),
  api: { getBin: vi.fn(), listRequests: vi.fn() },
}));
vi.mock('@/lib/sse', async () => ({
  ...(await vi.importActual<Record<string, unknown>>('@/lib/sse')),
  readBinStream: vi.fn(),
}));

const sessionOf = (over: Partial<{ token: string; expiresAt: string }> = {}) => ({
  token: 'rbs_test',
  expiresAt: '2999-01-01T00:00:00.000Z',
  user: { id: 'usr_1', email: 'a@b.c', name: 'A' },
  ...over,
});

afterEach(cleanup);

describe('session storage', () => {
  beforeEach(() => localStorage.clear());

  it('roundtrips a session', () => {
    saveSession(sessionOf());
    expect(getSession()?.token).toBe('rbs_test');
  });

  it('returns nothing when there is nothing', () => {
    expect(getSession()).toBeNull();
  });

  it('drops expired sessions instead of handing them out', () => {
    saveSession(sessionOf({ expiresAt: '2001-01-01T00:00:00.000Z' }));
    expect(getSession()).toBeNull();
    expect(localStorage.getItem('requestbin:session')).toBeNull();
  });

  it('survives corrupted storage', () => {
    localStorage.setItem('requestbin:session', '{not json');
    expect(getSession()).toBeNull();
  });

  it('clears', () => {
    saveSession(sessionOf());
    clearSession();
    expect(getSession()).toBeNull();
  });
});

describe('tokenFromHash prefixes', () => {
  it('accepts management tokens by default', () => {
    expect(tokenFromHash('#token=mgt_abc')).toBe('mgt_abc');
  });

  it('rejects other prefixes by default', () => {
    expect(tokenFromHash('#token=rbsh_abc')).toBeNull();
    expect(tokenFromHash('#token=rbi_abc')).toBeNull();
  });

  it('accepts the prefixes it is asked for', () => {
    expect(tokenFromHash('#token=rbsh_abc', ['rbsh_'])).toBe('rbsh_abc');
    expect(tokenFromHash('#token=rbi_x-y_z', ['rbi_'])).toBe('rbi_x-y_z');
  });

  it('still rejects garbage', () => {
    expect(tokenFromHash('#token=../../etc', ['rbsh_'])).toBeNull();
    expect(tokenFromHash('#token=', ['rbsh_'])).toBeNull();
    expect(tokenFromHash('', ['rbsh_'])).toBeNull();
  });
});

describe('useBinDashboard session tokens', () => {
  const metaFor = (workspaceId: string | null) => ({
    id: 'bin_w',
    name: null,
    captureUrl: 'http://api/b/bin_w',
    workspaceId,
    createdAt: '2026-01-01T00:00:00.000Z',
    expiresAt: '2999-01-01T00:00:00.000Z',
    requestCount: 0,
    response: null,
  });

  beforeEach(() => {
    localStorage.clear();
    window.location.hash = '';
    vi.mocked(api.listRequests).mockReset().mockResolvedValue({ items: [], nextCursor: null });
    vi.mocked(readBinStream)
      .mockReset()
      .mockReturnValue(new Promise(() => undefined));
  });

  it('falls back to the session when no management token exists', async () => {
    saveSession(sessionOf({ token: 'rbs_session' }));
    vi.mocked(api.getBin).mockReset().mockResolvedValue(metaFor('wsp_1'));
    renderHook(() => useBinDashboard('bin_w', false));
    await waitFor(() => expect(api.getBin).toHaveBeenCalledWith('bin_w', 'rbs_session'));
  });

  it('never stores a workspace bin into the local anonymous bin list', async () => {
    saveSession(sessionOf());
    vi.mocked(api.getBin).mockReset().mockResolvedValue(metaFor('wsp_1'));
    renderHook(() => useBinDashboard('bin_w', false));
    await waitFor(() => expect(api.getBin).toHaveBeenCalled());
    await waitFor(() => expect(api.listRequests).toHaveBeenCalled());
    expect(localStorage.getItem('requestbin:bins')).toBeNull();
  });

  it('still stores anonymous bins reached with a management token', async () => {
    window.location.hash = '#token=mgt_abc';
    vi.mocked(api.getBin).mockReset().mockResolvedValue(metaFor(null));
    renderHook(() => useBinDashboard('bin_w', false));
    await waitFor(() => expect(api.listRequests).toHaveBeenCalled());
    await waitFor(() => expect(localStorage.getItem('requestbin:bins')).not.toBeNull());
    const bins = JSON.parse(localStorage.getItem('requestbin:bins')!);
    expect(bins[0].token).toBe('mgt_abc');
  });

  it('shows missing-token unauthorized when signed out and no token exists', async () => {
    // A bin id no other test touched: incoming tokens are module-level in the hook.
    vi.mocked(api.getBin).mockReset();
    const { result } = renderHook(() => useBinDashboard('bin_lonely', false));
    await waitFor(() =>
      expect(result.current.phase).toEqual({ kind: 'unauthorized', reason: 'missing' }),
    );
    expect(api.getBin).not.toHaveBeenCalled();
  });
});
