// @vitest-environment jsdom
import type { CapturedRequestDetail, RequestSummary } from '@requestbin/shared';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ExportDialog } from '@/components/dashboard/export-dialog';
import { api } from '@/lib/api';

vi.mock('@/lib/api', async () => ({
  ...(await vi.importActual<Record<string, unknown>>('@/lib/api')),
  api: { listRequests: vi.fn(), getRequest: vi.fn() },
}));

const summary: RequestSummary = {
  id: 'r2',
  method: 'POST',
  path: '/b/bin_x/a',
  contentType: null,
  sizeBytes: 0,
  receivedAt: '2026-01-01T00:00:00.000Z',
};

const detail = (id: string, redacted: boolean): CapturedRequestDetail => ({
  id,
  binId: 'bin_x',
  method: 'POST',
  path: '/b/bin_x/a',
  query: {},
  headers: { authorization: [redacted ? '[REDACTED]' : 'Bearer real'] },
  headersRedacted: redacted,
  contentType: null,
  userAgent: null,
  body: { raw: '', encoding: 'utf8', parsed: null, isJson: false, sizeBytes: 0, multipart: null },
  receivedAt: '2026-01-01T00:00:00.000Z',
  source: { ip: null },
});

const saved: Blob[] = [];
const names: string[] = [];
let click: { mockRestore: () => void };

beforeEach(() => {
  saved.length = 0;
  names.length = 0;
  URL.createObjectURL = vi.fn((b: Blob) => (saved.push(b), 'blob:x'));
  URL.revokeObjectURL = vi.fn();
  click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
    this: HTMLAnchorElement,
  ) {
    names.push(this.download);
  });
  vi.mocked(api.listRequests)
    .mockReset()
    .mockResolvedValue({ items: [summary], nextCursor: null });
  vi.mocked(api.getRequest)
    .mockReset()
    .mockImplementation(async (_b, id, _t, redact = true) => detail(id, redact));
});
afterEach(() => {
  cleanup();
  click.mockRestore();
});

const setup = () => {
  const onClose = vi.fn();
  render(
    <ExportDialog
      binId="bin_x"
      token="tok"
      captureUrl="http://api.test:3001/b/bin_x"
      onClose={onClose}
    />,
  );
  return { onClose };
};

describe('ExportDialog', () => {
  it('downloads the bin as JSON with credentials masked, then closes', async () => {
    const { onClose } = setup();
    fireEvent.click(screen.getByRole('button', { name: 'Export' }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(names).toEqual(['bin_x.json']);
    const doc = JSON.parse(await saved[0]!.text());
    expect(doc).toMatchObject({ format: 'requestbin-export', redacted: true });
    expect(doc.requests).toHaveLength(1);
    expect(JSON.stringify(doc)).not.toContain('Bearer real');
    expect(api.getRequest).toHaveBeenCalledWith('bin_x', 'r2', 'tok', true);
  });

  it('exports HAR, and real credentials only after they are ticked', async () => {
    const { onClose } = setup();
    fireEvent.click(screen.getByLabelText(/HAR/));
    fireEvent.click(screen.getByLabelText(/Include credentials/));
    fireEvent.click(screen.getByRole('button', { name: 'Export' }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(names).toEqual(['bin_x.har']);
    const har = JSON.parse(await saved[0]!.text());
    expect(har.log.entries[0].request.headers).toEqual([
      { name: 'authorization', value: 'Bearer real' },
    ]);
    expect(api.getRequest).toHaveBeenCalledWith('bin_x', 'r2', 'tok', false);
  });

  it('shows the failure and downloads nothing when the bin cannot be read', async () => {
    vi.mocked(api.getRequest).mockRejectedValue(new Error('Could not reach the RequestBin API.'));
    const { onClose } = setup();
    fireEvent.click(screen.getByRole('button', { name: 'Export' }));
    expect((await screen.findByRole('alert')).textContent).toContain('Could not reach');
    expect(saved).toHaveLength(0);
    expect(onClose).not.toHaveBeenCalled();
  });

  it('cancels a running export without downloading', async () => {
    let release!: () => void;
    vi.mocked(api.listRequests).mockReturnValue(
      new Promise((resolve) => {
        release = () => resolve({ items: [summary], nextCursor: null });
      }),
    );
    const { onClose } = setup();
    fireEvent.click(screen.getByRole('button', { name: 'Export' }));
    await screen.findByRole('status');
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    release();
    await new Promise((r) => setTimeout(r, 20));
    expect(onClose).toHaveBeenCalled();
    expect(saved).toHaveLength(0);
  });
});
