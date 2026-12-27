// @vitest-environment jsdom
import type { CapturedRequestDetail } from '@requestbin/shared';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ReplayDialog } from '@/components/dashboard/replay-dialog';

const CAPTURE_URL = 'http://api.test:3001/b/bin_x';

const detail = (over: Partial<CapturedRequestDetail> = {}): CapturedRequestDetail => ({
  id: 'req_1',
  binId: 'bin_x',
  method: 'POST',
  path: '/b/bin_x/hooks/stripe',
  query: { source: ['local'] },
  headers: {
    'content-type': ['application/json'],
    authorization: ['Bearer sk_live_1'],
  },
  headersRedacted: false,
  contentType: 'application/json',
  userAgent: null,
  body: {
    raw: '{"a":1}',
    encoding: 'utf8',
    parsed: { a: 1 },
    isJson: true,
    sizeBytes: 7,
    multipart: null,
  },
  receivedAt: '2026-12-24T18:00:00.000Z',
  source: { ip: null },
  ...over,
});

beforeEach(() => localStorage.clear());
afterEach(cleanup);

const setup = (d = detail()) => {
  const onClose = vi.fn();
  render(<ReplayDialog detail={d} captureUrl={CAPTURE_URL} onClose={onClose} />);
  return { onClose };
};
const field = (label: string | RegExp, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
const curl = () => screen.queryByLabelText('cURL command')?.textContent ?? null;

describe('ReplayDialog', () => {
  it('starts from the capture, without its credentials, and asks for a destination', () => {
    setup();
    expect(screen.getByRole('alert').textContent).toBe('Enter the URL to send to.');
    expect((screen.getByLabelText(/Headers/) as HTMLTextAreaElement).value).toBe(
      'content-type: application/json',
    );
    expect(screen.getByText(/Left out because they are credentials: authorization/)).toBeTruthy();
    expect(
      (screen.getByRole('button', { name: /Copy as cURL/ }) as HTMLButtonElement).disabled,
    ).toBe(true);
    expect((screen.getByLabelText('Body') as HTMLTextAreaElement).value).toBe('{"a":1}');
  });

  it('shows the cURL of what was edited and copies it', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    setup();
    field('Send to', 'http://localhost:3000/webhooks');
    field('Method', 'PUT');
    field(/Headers/, 'content-type: application/json\nx-extra: 1');
    field('Body', '{"a":2}');

    expect(curl()).toContain("curl -X PUT 'http://localhost:3000/webhooks'");
    expect(curl()).toContain("-H 'x-extra: 1'");
    expect(curl()).toContain('--data-raw \'{"a":2}\'');
    expect(curl()).toContain("-H 'x-requestbin-replay: req_1'");
    expect(curl()).not.toContain('sk_live_1');

    fireEvent.click(screen.getByRole('button', { name: /Copy as cURL/ }));
    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));
    expect(writeText.mock.calls[0]![0]).toBe(curl());
  });

  it('remembers the destination without the captured sub-path, for the next request', async () => {
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: vi.fn().mockResolvedValue(undefined) },
      configurable: true,
    });
    setup();
    field('Send to', 'http://localhost:3000/webhooks');
    fireEvent.click(screen.getByRole('button', { name: /Copy as cURL/ }));
    await waitFor(() => expect(localStorage.getItem('requestbin:replayTarget')).not.toBeNull());
    expect(localStorage.getItem('requestbin:replayTarget')).toBe('http://localhost:3000/webhooks');

    cleanup();
    setup();
    expect((screen.getByLabelText('Send to') as HTMLInputElement).value).toBe(
      'http://localhost:3000/webhooks/hooks/stripe?source=local',
    );
  });

  it('explains problems instead of producing a command', () => {
    setup();
    field('Send to', CAPTURE_URL);
    expect(screen.getByRole('alert').textContent).toContain('loop');
    field('Send to', 'http://localhost:3000');
    field(/Headers/, 'broken');
    expect(screen.getByRole('alert').textContent).toContain('Header line 1');
    expect(curl()).toBeNull();
  });

  it('leaves the body out of GET and sends a binary body unchanged', () => {
    setup();
    field('Send to', 'http://localhost:3000');
    field('Method', 'GET');
    expect(curl()).not.toContain('--data');
    cleanup();

    setup(
      detail({
        body: {
          raw: 'AAEC',
          encoding: 'base64',
          parsed: null,
          isJson: false,
          sizeBytes: 3,
          multipart: null,
        },
      }),
    );
    field('Send to', 'http://localhost:3000');
    expect(screen.getByText(/Binary body, 3 bytes, sent unchanged/)).toBeTruthy();
    expect(curl()).toContain("printf '%s' 'AAEC' | base64 -d | curl");
  });

  it('closes from the Close button', () => {
    const { onClose } = setup();
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(onClose).toHaveBeenCalled();
  });
});
