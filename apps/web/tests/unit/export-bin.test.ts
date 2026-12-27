import type { CapturedRequestDetail, RequestSummary } from '@requestbin/shared';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { collectBin, ExportCancelled } from '@/lib/export-bin';
import { api } from '@/lib/api';

vi.mock('@/lib/api', async () => ({
  ...(await vi.importActual<Record<string, unknown>>('@/lib/api')),
  api: { listRequests: vi.fn(), getRequest: vi.fn() },
}));

const summary = (id: string): RequestSummary => ({
  id,
  method: 'POST',
  path: '/b/bin_x',
  contentType: null,
  sizeBytes: 0,
  receivedAt: '2026-01-01T00:00:00.000Z',
});
const detail = (id: string, redacted: boolean): CapturedRequestDetail => ({
  id,
  binId: 'bin_x',
  method: 'POST',
  path: '/b/bin_x',
  query: {},
  headers: {},
  headersRedacted: redacted,
  contentType: null,
  userAgent: null,
  body: { raw: '', encoding: 'utf8', parsed: null, isJson: false, sizeBytes: 0, multipart: null },
  receivedAt: '2026-01-01T00:00:00.000Z',
  source: { ip: null },
});

beforeEach(() => {
  vi.mocked(api.listRequests).mockReset();
  vi.mocked(api.getRequest).mockReset();
  vi.mocked(api.getRequest).mockImplementation(async (_b, id, _t, redact = true) =>
    detail(id, redact),
  );
});

describe('collectBin', () => {
  it('pages through the whole bin and returns it oldest first', async () => {
    vi.mocked(api.listRequests)
      .mockResolvedValueOnce({ items: [summary('r3'), summary('r2')], nextCursor: 'c1' })
      .mockResolvedValueOnce({ items: [summary('r1')], nextCursor: null });
    const progress = vi.fn();
    const out = await collectBin('bin_x', 'tok', { redact: true, onProgress: progress });
    expect(out.map((r) => r.id)).toEqual(['r1', 'r2', 'r3']);
    expect(api.listRequests).toHaveBeenNthCalledWith(2, 'bin_x', 'tok', {
      limit: 100,
      cursor: 'c1',
    });
    expect(progress).toHaveBeenLastCalledWith(3, 3);
  });

  it('asks for real header values only when told to', async () => {
    vi.mocked(api.listRequests).mockResolvedValue({ items: [summary('r1')], nextCursor: null });
    const redacted = await collectBin('bin_x', 'tok', { redact: true });
    expect(redacted[0]!.headersRedacted).toBe(true);
    const real = await collectBin('bin_x', 'tok', { redact: false });
    expect(real[0]!.headersRedacted).toBe(false);
  });

  it('returns an empty list for an empty bin', async () => {
    vi.mocked(api.listRequests).mockResolvedValue({ items: [], nextCursor: null });
    expect(await collectBin('bin_x', 'tok', { redact: true })).toEqual([]);
  });

  it('stops when cancelled and fetches nothing more', async () => {
    const ids = Array.from({ length: 30 }, (_, i) => `r${i}`);
    vi.mocked(api.listRequests).mockResolvedValue({ items: ids.map(summary), nextCursor: null });
    const abort = new AbortController();
    vi.mocked(api.getRequest).mockImplementation(async (_b, id) => {
      abort.abort();
      return detail(id, true);
    });
    await expect(
      collectBin('bin_x', 'tok', { redact: true, signal: abort.signal }),
    ).rejects.toBeInstanceOf(ExportCancelled);
    expect(vi.mocked(api.getRequest).mock.calls.length).toBeLessThan(30);
  });

  it('fails as a whole when a request cannot be read, rather than exporting a partial bin', async () => {
    vi.mocked(api.listRequests).mockResolvedValue({
      items: [summary('r2'), summary('r1')],
      nextCursor: null,
    });
    vi.mocked(api.getRequest).mockImplementation(async (_b, id) => {
      if (id === 'r1') throw new Error('boom');
      return detail(id, true);
    });
    await expect(collectBin('bin_x', 'tok', { redact: true })).rejects.toThrow('boom');
  });
});
