// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CreateBin } from '@/components/create-bin';
import { api, auth } from '@/lib/api';
import { saveSession } from '@/lib/session';

vi.mock('@/lib/api', async () => ({
  ...(await vi.importActual<Record<string, unknown>>('@/lib/api')),
  api: { createBin: vi.fn() },
  auth: { config: vi.fn() },
}));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));

const configOf = (mode: 'off' | 'optional' | 'required') => ({
  mode,
  registrationOpen: false,
});

afterEach(cleanup);
beforeEach(() => {
  localStorage.clear();
  vi.mocked(api.createBin).mockReset();
  vi.mocked(auth.config).mockReset().mockResolvedValue(configOf('off'));
});

describe('CreateBin auth awareness', () => {
  it('creates anonymously with no token when auth is off', async () => {
    vi.mocked(api.createBin).mockResolvedValue({
      id: 'bin_1',
      managementToken: 'mgt_x',
    } as never);
    render(<CreateBin />);
    fireEvent.click(screen.getByRole('button', { name: /create a bin/i }));
    await waitFor(() => expect(api.createBin).toHaveBeenCalledWith(expect.anything(), undefined));
  });

  it('shows the sign-in prompt instead of the form in required mode when signed out', async () => {
    vi.mocked(auth.config).mockResolvedValue(configOf('required'));
    render(<CreateBin />);
    await waitFor(() =>
      expect(screen.getByText(/requires an account to create bins/)).toBeTruthy(),
    );
    expect(screen.queryByRole('button', { name: /create a bin/i })).toBeNull();
  });

  it('keeps the form in required mode when signed in, and passes the session', async () => {
    vi.mocked(auth.config).mockResolvedValue(configOf('required'));
    saveSession({
      token: 'rbs_in',
      expiresAt: '2999-01-01T00:00:00.000Z',
      user: { id: 'usr_1', email: 'a@b.c', name: 'A' },
    });
    vi.mocked(api.createBin).mockResolvedValue({
      id: 'bin_1',
      managementToken: null,
    } as never);
    render(<CreateBin />);
    await waitFor(() => expect(screen.getByRole('button', { name: /create a bin/i })).toBeTruthy());
    fireEvent.click(screen.getByRole('button', { name: /create a bin/i }));
    await waitFor(() => expect(api.createBin).toHaveBeenCalledWith(expect.anything(), 'rbs_in'));
  });

  it('does not keep a null management token in local storage', async () => {
    saveSession({
      token: 'rbs_in',
      expiresAt: '2999-01-01T00:00:00.000Z',
      user: { id: 'usr_1', email: 'a@b.c', name: 'A' },
    });
    vi.mocked(api.createBin).mockResolvedValue({
      id: 'bin_ws',
      managementToken: null,
      name: null,
      captureUrl: 'http://x/b/bin_ws',
      createdAt: '2026-01-01T00:00:00.000Z',
      expiresAt: '2999-01-01T00:00:00.000Z',
    } as never);
    render(<CreateBin />);
    fireEvent.click(screen.getByRole('button', { name: /create a bin/i }));
    await waitFor(() => expect(api.createBin).toHaveBeenCalled());
    await waitFor(() => expect(api.createBin).toHaveReturned());
    expect(localStorage.getItem('requestbin:bins')).toBeNull();
  });
});
