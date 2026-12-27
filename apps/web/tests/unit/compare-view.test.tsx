// @vitest-environment jsdom
import {
  REDACTED_VALUE,
  type CapturedRequestDetail,
  type RequestSummary,
} from '@requestbin/shared';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CompareView } from '@/components/dashboard/compare-view';
import { RequestDetail } from '@/components/dashboard/request-detail';
import { RequestList } from '@/components/dashboard/request-list';
import { api, ApiError } from '@/lib/api';

vi.mock('@/lib/api', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown> & { api: Record<string, unknown> }>();
  return { ...actual, api: { ...actual.api, getRequest: vi.fn() } };
});

afterEach(cleanup);

const detail = (id: string, over: Partial<CapturedRequestDetail> = {}): CapturedRequestDetail => ({
  id,
  binId: 'bin_x',
  method: 'POST',
  path: '/b/bin_x/hooks',
  query: {},
  headers: { 'content-type': ['application/json'] },
  headersRedacted: false,
  contentType: 'application/json',
  userAgent: 'curl/8',
  body: {
    raw: '{"a":1}',
    encoding: 'utf8',
    parsed: { a: 1 },
    isJson: true,
    sizeBytes: 7,
    multipart: null,
  },
  receivedAt: '2026-12-24T18:00:00.000Z',
  source: { ip: '10.0.0.1' },
  ...over,
});

const jsonBody = (value: unknown) => {
  const raw = JSON.stringify(value);
  return {
    raw,
    encoding: 'utf8' as const,
    parsed: value,
    isJson: true,
    sizeBytes: raw.length,
    multipart: null,
  };
};

function serve(
  map: Record<string, CapturedRequestDetail | ((redact: boolean) => CapturedRequestDetail)>,
) {
  vi.mocked(api.getRequest).mockImplementation(async (_bin, id, _token, redact = true) => {
    const entry = map[id];
    if (!entry) throw new ApiError(404, 'REQUEST_NOT_FOUND', 'gone');
    return typeof entry === 'function' ? entry(redact) : entry;
  });
}

const renderView = (over: Partial<Parameters<typeof CompareView>[0]> = {}) => {
  const props = { onSwap: vi.fn(), onClose: vi.fn() };
  render(<CompareView binId="bin_x" token="tok" aId="req_a" bId="req_b" {...props} {...over} />);
  return props;
};

beforeEach(() => {
  vi.mocked(api.getRequest).mockReset();
});

describe('CompareView', () => {
  it('shows what differs in the summary, query, headers and JSON body', async () => {
    serve({
      req_a: detail('req_a', {
        query: { page: ['1'], gone: ['x'] },
        headers: { 'content-type': ['application/json'], 'x-env': ['staging'], 'x-old': ['1'] },
        body: jsonBody({ id: 1, name: 'ana' }),
      }),
      req_b: detail('req_b', {
        method: 'PUT',
        receivedAt: '2026-12-24T18:02:03.000Z',
        query: { page: ['2'] },
        headers: { 'content-type': ['application/json'], 'x-env': ['prod'], 'x-new': ['1'] },
        body: jsonBody({ id: 1, name: 'bia' }),
      }),
    });
    renderView();

    expect(await screen.findByText('B arrived 2 min 3 s after A')).toBeTruthy();
    expect(screen.getAllByText('PUT').length).toBeGreaterThan(0);

    const headers = screen.getByRole('heading', { name: /Headers/ }).closest('section')!;
    expect(within(headers).getByText('x-env')).toBeTruthy();
    expect(within(headers).getByText('staging')).toBeTruthy();
    expect(within(headers).getByText('prod')).toBeTruthy();
    expect(within(headers).getByText('x-old')).toBeTruthy();
    expect(within(headers).getByText('x-new')).toBeTruthy();
    expect(within(headers).queryByText('content-type')).toBeNull();

    const query = screen.getByRole('heading', { name: /Query parameters/ }).closest('section')!;
    expect(within(query).getByText('page')).toBeTruthy();
    expect(within(query).getByText('gone')).toBeTruthy();

    const bodySection = screen.getByRole('heading', { name: 'Body' }).closest('section')!;
    expect(within(bodySection).getByText('name')).toBeTruthy();
    expect(within(bodySection).getByText('"ana"')).toBeTruthy();
    expect(within(bodySection).getByText('"bia"')).toBeTruthy();
    expect(within(bodySection).queryByText('id')).toBeNull();
  });

  it('counts only the differences next to each section title', async () => {
    serve({
      req_a: detail('req_a', { headers: { a: ['1'], b: ['1'], c: ['1'] } }),
      req_b: detail('req_b', { headers: { a: ['1'], b: ['2'], d: ['1'] } }),
    });
    renderView();
    const title = await screen.findByRole('heading', { name: /Headers/ });
    expect(title.textContent).toContain('3');
  });

  it('can show the unchanged rows too', async () => {
    serve({ req_a: detail('req_a'), req_b: detail('req_b') });
    renderView();
    await screen.findByText('Comparing two requests');
    const headers = screen.getByRole('heading', { name: /Headers/ }).closest('section')!;
    expect(within(headers).getByText('No differences.')).toBeTruthy();
    fireEvent.click(screen.getByLabelText('Hide unchanged'));
    expect(within(headers).getByText('content-type')).toBeTruthy();
  });

  it('says so when the bodies are identical', async () => {
    serve({ req_a: detail('req_a'), req_b: detail('req_b') });
    renderView();
    expect(await screen.findByText('The bodies are identical.')).toBeTruthy();
  });

  it('does not claim redacted headers match, and reveals them on request', async () => {
    serve({
      req_a: (redact) =>
        detail('req_a', { headers: { authorization: [redact ? REDACTED_VALUE : 'Bearer one'] } }),
      req_b: (redact) =>
        detail('req_b', { headers: { authorization: [redact ? REDACTED_VALUE : 'Bearer two'] } }),
    });
    renderView();
    expect(await screen.findByText(/cannot be compared/)).toBeTruthy();
    expect(screen.getAllByText('not comparable').length).toBe(1);
    expect(vi.mocked(api.getRequest).mock.calls.every((c) => c[3] === true)).toBe(true);

    fireEvent.click(screen.getByRole('button', { name: 'Reveal sensitive' }));
    expect(await screen.findByText('Bearer one')).toBeTruthy();
    expect(screen.getByText('Bearer two')).toBeTruthy();
    expect(screen.getByText('changed')).toBeTruthy();
    expect(vi.mocked(api.getRequest).mock.calls.some((c) => c[3] === false)).toBe(true);
  });

  it('renders captured content as text, never as HTML', async () => {
    const evil = '<img src=x onerror="window.__pwned=1">';
    serve({
      req_a: detail('req_a', { headers: { 'x-evil': ['safe'] }, body: jsonBody({ k: 'a' }) }),
      req_b: detail('req_b', { headers: { 'x-evil': [evil] }, body: jsonBody({ k: evil }) }),
    });
    const { container } = render(
      <CompareView
        binId="bin_x"
        token="tok"
        aId="req_a"
        bId="req_b"
        onSwap={vi.fn()}
        onClose={vi.fn()}
      />,
    );
    await screen.findByText('Comparing two requests');
    await waitFor(() => expect(screen.getAllByText(evil).length).toBeGreaterThan(0));
    expect(container.querySelector('img')).toBeNull();
  });

  it('diffs a plain text body line by line', async () => {
    const text = (raw: string) => ({
      raw,
      encoding: 'utf8' as const,
      parsed: null,
      isJson: false,
      sizeBytes: raw.length,
      multipart: null,
    });
    serve({
      req_a: detail('req_a', { body: text('one\ntwo\nthree') }),
      req_b: detail('req_b', { body: text('one\n2\nthree') }),
    });
    renderView();
    const diff = await screen.findByLabelText('Body diff');
    expect(diff.textContent).toContain('two');
    expect(diff.textContent).toContain('2');
  });

  it('hands swap and close back to the dashboard', async () => {
    serve({ req_a: detail('req_a'), req_b: detail('req_b') });
    const { onSwap, onClose } = renderView();
    await screen.findByText('Comparing two requests');
    fireEvent.click(screen.getByRole('button', { name: /Swap/ }));
    fireEvent.click(screen.getByRole('button', { name: /Close/ }));
    expect(onSwap).toHaveBeenCalledOnce();
    expect(onClose).toHaveBeenCalledOnce();
  });

  it('explains a request that is no longer available and can retry', async () => {
    serve({ req_a: detail('req_a') });
    renderView();
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toMatch(/no longer available/);
    serve({ req_a: detail('req_a'), req_b: detail('req_b') });
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('The bodies are identical.')).toBeTruthy();
  });
});

describe('starting a comparison', () => {
  it('offers Compare on a loaded request', () => {
    const onCompare = vi.fn();
    render(
      <RequestDetail
        state={{ status: 'ready', detail: detail('req_a') }}
        captureUrl="http://x/b/bin_x"
        reveal={false}
        onToggleReveal={vi.fn()}
        onRetry={vi.fn()}
        onCompare={onCompare}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: /Compare/ }));
    expect(onCompare).toHaveBeenCalledOnce();
  });

  it('shows a way out while the list is waiting for the second request', () => {
    const onCancelPicking = vi.fn();
    render(
      <RequestList
        items={[]}
        loading={false}
        selectedId="req_a"
        onSelect={vi.fn()}
        paused={false}
        onPausedChange={vi.fn()}
        pendingCount={0}
        search=""
        onSearchChange={vi.fn()}
        fresh={new Set()}
        hasMore={false}
        loadingMore={false}
        onLoadMore={vi.fn()}
        picking
        onCancelPicking={onCancelPicking}
      />,
    );
    expect(screen.getByRole('status').textContent).toMatch(/Choose the request to compare with/);
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onCancelPicking).toHaveBeenCalledOnce();
  });
});

describe('request list while comparing', () => {
  it('marks which rows are A and B', () => {
    const item = (id: string): RequestSummary => ({
      id,
      method: 'POST',
      path: '/b/bin_x/' + id,
      contentType: null,
      sizeBytes: 1,
      receivedAt: '2026-12-24T18:00:00.000Z',
    });
    render(
      <RequestList
        items={[item('req_a'), item('req_b'), item('req_c')]}
        loading={false}
        selectedId="req_a"
        onSelect={vi.fn()}
        paused={false}
        onPausedChange={vi.fn()}
        pendingCount={0}
        search=""
        onSearchChange={vi.fn()}
        fresh={new Set()}
        hasMore={false}
        loadingMore={false}
        onLoadMore={vi.fn()}
        compareLabels={{ a: 'req_a', b: 'req_c' }}
      />,
    );
    expect(screen.getByTitle('Request A')).toBeTruthy();
    expect(screen.getByTitle('Request B')).toBeTruthy();
    expect(screen.queryAllByTitle(/^Request [AB]$/)).toHaveLength(2);
  });
});
