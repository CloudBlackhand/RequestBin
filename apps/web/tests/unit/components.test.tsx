// @vitest-environment jsdom
import type { CapturedRequestDetail, RequestSummary } from '@requestbin/shared';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BodyView } from '@/components/dashboard/body-view';
import { RequestDetail } from '@/components/dashboard/request-detail';
import { RequestList } from '@/components/dashboard/request-list';

afterEach(cleanup);

const CAPTURE_URL = 'http://api.test:3001/b/bin_x';

const HOSTILE =
  '<img src=x onerror="window.__pwned=1"><script>window.__pwned=1</script><b>bold</b>';

const body = (raw: string, over: Partial<CapturedRequestDetail['body']> = {}) => ({
  raw,
  encoding: 'utf8' as const,
  parsed: null,
  isJson: false,
  sizeBytes: raw.length,
  multipart: null,
  ...over,
});

const detail = (over: Partial<CapturedRequestDetail> = {}): CapturedRequestDetail => ({
  id: 'req_1',
  binId: 'bin_x',
  method: 'POST',
  path: '/b/bin_x',
  query: { source: ['local'], tag: ['a', 'b'] },
  headers: {
    authorization: ['[REDACTED]'],
    'content-type': ['application/json'],
    'x-debug-token': ['demo-token'],
  },
  headersRedacted: true,
  contentType: 'application/json',
  userAgent: 'curl/8.7.1',
  body: body('{"a":1}', { parsed: { a: 1 }, isJson: true }),
  receivedAt: '2026-12-24T18:00:00.000Z',
  source: { ip: '203.0.113.10' },
  ...over,
});

describe('captured content is rendered inertly', () => {
  it('renders raw HTML bodies as text, not elements', () => {
    const { container } = render(<BodyView body={body(HOSTILE)} contentType="text/html" />);
    expect(container.querySelector('img, script, b')).toBeNull();
    expect(container.textContent).toContain(HOSTILE);
    expect((window as unknown as { __pwned?: number }).__pwned).toBeUndefined();
  });

  it('renders HTML inside JSON strings as text', () => {
    const raw = JSON.stringify({ html: HOSTILE });
    const { container } = render(
      <BodyView
        body={body(raw, { isJson: true, parsed: { html: HOSTILE } })}
        contentType="application/json"
      />,
    );
    expect(container.querySelector('img, script, b')).toBeNull();
    expect(container.textContent).toContain('onerror');
  });

  it('renders HTML in headers, query values and paths as text', () => {
    const { container } = render(
      <RequestDetail
        captureUrl={CAPTURE_URL}
        state={{
          status: 'ready',
          detail: detail({
            path: `/b/bin_x/${HOSTILE}`,
            query: { [HOSTILE]: [HOSTILE] },
            headers: { 'x-evil': [HOSTILE] },
            userAgent: HOSTILE,
          }),
        }}
        reveal={false}
        onToggleReveal={() => undefined}
        onRetry={() => undefined}
      />,
    );
    expect(container.querySelector('img, script, b')).toBeNull();
    expect(container.textContent).toContain('onerror');
  });
});

describe('BodyView', () => {
  it('shows an empty state for empty bodies', () => {
    render(<BodyView body={body('', { sizeBytes: 0 })} contentType={null} />);
    expect(screen.getByText('This request has no body.')).toBeTruthy();
  });

  it('defaults to Pretty for JSON and lets you switch to the exact raw text', () => {
    const raw = '{ "a" :   1 }';
    render(
      <BodyView
        body={body(raw, { isJson: true, parsed: { a: 1 } })}
        contentType="application/json"
      />,
    );
    expect(screen.getByLabelText('Formatted JSON body').textContent).toBe('{\n  "a": 1\n}');
    fireEvent.click(screen.getByRole('tab', { name: 'Raw' }));
    expect(screen.getByLabelText('Raw body').textContent).toBe(raw);
  });

  it('offers a Form view for urlencoded bodies', () => {
    render(
      <BodyView body={body('a=1&b=two%20words')} contentType="application/x-www-form-urlencoded" />,
    );
    expect(screen.getByText('two words')).toBeTruthy();
    expect(screen.getByRole('tab', { name: 'Form' })).toBeTruthy();
  });

  it('flags base64 bodies and offers only the raw view', () => {
    render(
      <BodyView
        body={body('/+8AgA==', { encoding: 'base64' })}
        contentType="application/octet-stream"
      />,
    );
    expect(screen.getByText(/shown as base64/)).toBeTruthy();
    expect(screen.queryByRole('tab', { name: 'Pretty' })).toBeNull();
  });

  it('truncates very large bodies until asked to show all', () => {
    const raw = 'x'.repeat(250_000);
    render(<BodyView body={body(raw)} contentType="text/plain" />);
    expect(screen.getByLabelText('Raw body').textContent!.length).toBeLessThan(250_000);
    fireEvent.click(screen.getByRole('button', { name: 'Show all' }));
    expect(screen.getByLabelText('Raw body').textContent!.length).toBe(250_000);
  });
});

describe('BodyView multipart', () => {
  const part = (over: Record<string, unknown> = {}) => ({
    name: 'title',
    filename: null,
    contentType: null,
    sizeBytes: 5,
    headers: {},
    text: 'Hello',
    textTruncated: false,
    ...over,
  });
  const multipartBody = (parts: ReturnType<typeof part>[], truncated = false) =>
    body('--b raw multipart body', { multipart: { parts, truncated } });

  it('opens on Parts, listing fields and files, and still offers the exact raw body', () => {
    render(
      <BodyView
        contentType="multipart/form-data; boundary=b"
        body={multipartBody([
          part(),
          part({
            name: 'img',
            filename: 'a.png',
            contentType: 'image/png',
            sizeBytes: 2048,
            text: null,
          }),
          part({ name: 'empty', sizeBytes: 0, text: '' }),
        ])}
      />,
    );
    expect(screen.getByRole('tab', { name: 'Parts (3)', selected: true })).toBeTruthy();
    expect(screen.getByText('title')).toBeTruthy();
    expect(screen.getByLabelText('Value of title').textContent).toBe('Hello');
    expect(screen.getByText('a.png')).toBeTruthy();
    expect(screen.getByText('image/png')).toBeTruthy();
    expect(screen.getByText(/Binary content, 2.0 KB/)).toBeTruthy();
    expect(screen.getByText('(empty)')).toBeTruthy();

    fireEvent.click(screen.getByRole('tab', { name: 'Raw' }));
    expect(screen.getByLabelText('Raw body').textContent).toBe('--b raw multipart body');
  });

  it('renders part values as text, never as markup', () => {
    const { container } = render(
      <BodyView
        contentType="multipart/form-data; boundary=b"
        body={multipartBody([part({ name: HOSTILE, text: HOSTILE, filename: HOSTILE })])}
      />,
    );
    expect(container.querySelector('img, script, b')).toBeNull();
    expect((window as unknown as { __pwned?: number }).__pwned).toBeUndefined();
    expect(container.textContent).toContain('onerror');
  });

  it('says so when values or the part list were cut', () => {
    render(
      <BodyView
        contentType="multipart/form-data; boundary=b"
        body={multipartBody([part({ textTruncated: true })], true)}
      />,
    );
    expect(screen.getByText(/Showing the start of a larger value/)).toBeTruthy();
    expect(screen.getByText('Showing the first 1 parts.')).toBeTruthy();
  });

  it('has no Parts tab for other bodies', () => {
    render(<BodyView contentType="text/plain" body={body('hello')} />);
    expect(screen.queryByRole('tab', { name: /Parts/ })).toBeNull();
  });
});

describe('RequestDetail', () => {
  it('copies the request as a cURL command without leaking redacted headers', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    render(
      <RequestDetail
        captureUrl={CAPTURE_URL}
        state={{ status: 'ready', detail: detail() }}
        reveal={false}
        onToggleReveal={() => undefined}
        onRetry={() => undefined}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: /Copy as cURL/ }));
    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));
    const command = writeText.mock.calls[0]![0] as string;
    expect(command).toContain(
      `curl -X POST 'http://api.test:3001/b/bin_x?source=local&tag=a&tag=b'`,
    );
    expect(command).toContain(`-H 'authorization: [REDACTED]'`);
    expect(command).toContain(`--data-raw '{"a":1}'`);
  });

  it('downloads the request as JSON or HAR exactly as loaded', async () => {
    const saved: Blob[] = [];
    const names: string[] = [];
    URL.createObjectURL = vi.fn((b: Blob) => (saved.push(b), 'blob:x'));
    URL.revokeObjectURL = vi.fn();
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      names.push(this.download);
    });
    render(
      <RequestDetail
        captureUrl={CAPTURE_URL}
        state={{ status: 'ready', detail: detail() }}
        reveal={false}
        onToggleReveal={() => undefined}
        onRetry={() => undefined}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: /JSON/ }));
    fireEvent.click(screen.getByRole('button', { name: /HAR/ }));
    expect(names).toEqual([`${detail().id}.json`, `${detail().id}.har`]);
    const json = JSON.parse(await saved[0]!.text());
    expect(json).toMatchObject({ format: 'requestbin-export', redacted: true });
    expect(json.requests[0].headers.authorization).toEqual(['[REDACTED]']);
    const har = JSON.parse(await saved[1]!.text());
    expect(har.log.entries[0].request.method).toBe('POST');
    expect(JSON.stringify(har)).not.toContain('Bearer');
    click.mockRestore();
  });

  it('masks sensitive headers and never renders their values', () => {
    const { container } = render(
      <RequestDetail
        captureUrl={CAPTURE_URL}
        state={{ status: 'ready', detail: detail() }}
        reveal={false}
        onToggleReveal={() => undefined}
        onRetry={() => undefined}
      />,
    );
    expect(screen.getByText('authorization')).toBeTruthy();
    expect(screen.getAllByText('hidden')).toHaveLength(1);
    expect(container.textContent).not.toContain('Bearer');
    expect(screen.getByRole('button', { name: /Reveal sensitive/ })).toBeTruthy();
  });

  it('offers to hide again and warns when sensitive values are revealed', () => {
    const onToggle = vi.fn();
    render(
      <RequestDetail
        captureUrl={CAPTURE_URL}
        state={{
          status: 'ready',
          detail: detail({ headers: { authorization: ['Bearer secret'] }, headersRedacted: false }),
        }}
        reveal
        onToggleReveal={onToggle}
        onRetry={() => undefined}
      />,
    );
    expect(screen.getByText('Bearer secret')).toBeTruthy();
    expect(screen.getByText(/Sensitive header values are visible/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /Hide sensitive/ }));
    expect(onToggle).toHaveBeenCalled();
  });

  it('preserves repeated query values and header order grouping', () => {
    render(
      <RequestDetail
        captureUrl={CAPTURE_URL}
        state={{ status: 'ready', detail: detail() }}
        reveal={false}
        onToggleReveal={() => undefined}
        onRetry={() => undefined}
      />,
    );
    expect(screen.getByText('local')).toBeTruthy();
    expect(screen.getByText('a')).toBeTruthy();
    expect(screen.getByText('b')).toBeTruthy();
  });

  it('shows loading and retryable error states', () => {
    const onRetry = vi.fn();
    const { rerender } = render(
      <RequestDetail
        captureUrl={CAPTURE_URL}
        state={{ status: 'loading' }}
        reveal={false}
        onToggleReveal={() => undefined}
        onRetry={onRetry}
      />,
    );
    expect(screen.getByLabelText('Loading request')).toBeTruthy();
    rerender(
      <RequestDetail
        captureUrl={CAPTURE_URL}
        state={{ status: 'error', message: 'Boom' }}
        reveal={false}
        onToggleReveal={() => undefined}
        onRetry={onRetry}
      />,
    );
    expect(screen.getByRole('alert').textContent).toContain('Boom');
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(onRetry).toHaveBeenCalled();
  });
});

describe('RequestList', () => {
  const items: RequestSummary[] = [
    {
      id: 'req_3',
      method: 'POST',
      path: '/b/bin_x/hooks/stripe',
      contentType: 'application/json',
      sizeBytes: 42,
      receivedAt: new Date().toISOString(),
    },
    {
      id: 'req_2',
      method: 'GET',
      path: '/b/bin_x',
      contentType: null,
      sizeBytes: 0,
      receivedAt: new Date().toISOString(),
    },
  ];
  const props = {
    loading: false,
    selectedId: null,
    onSelect: () => undefined,
    paused: false,
    onPausedChange: () => undefined,
    pendingCount: 0,
    search: '',
    onSearchChange: () => undefined,
    fresh: new Set<string>(),
    hasMore: false,
    loadingMore: false,
    onLoadMore: () => undefined,
  };

  it('groups by day, strips the bin prefix from paths and reports selection', () => {
    const onSelect = vi.fn();
    render(<RequestList {...props} items={items} onSelect={onSelect} selectedId="req_2" />);
    expect(screen.getByText('Today')).toBeTruthy();
    expect(screen.getByText('/hooks/stripe')).toBeTruthy();
    expect(screen.getByRole('button', { name: /GET/ }).getAttribute('aria-current')).toBe('true');
    fireEvent.click(screen.getByRole('button', { name: /POST/ }));
    expect(onSelect).toHaveBeenCalledWith('req_3');
  });

  it('filters with the search box and explains empty results', () => {
    const { rerender } = render(<RequestList {...props} items={items} search="stripe" />);
    expect(screen.queryByRole('button', { name: /GET/ })).toBeNull();
    rerender(<RequestList {...props} items={items} search="nothing" />);
    expect(screen.getByText(/No requests match/)).toBeTruthy();
  });

  it('adds server matches from headers and bodies, says where, and keeps method/path matches', () => {
    const older: RequestSummary = {
      id: 'req_1',
      method: 'PUT',
      path: '/b/bin_x/elsewhere',
      contentType: 'text/plain',
      sizeBytes: 5,
      receivedAt: new Date().toISOString(),
    };
    const searchResults = {
      status: 'ready' as const,
      truncated: false,
      hits: new Map([
        ['req_1', { ...older, matches: ['body' as const, 'headers' as const] }],
        ['req_3', { ...items[0]!, matches: ['path' as const] }],
      ]),
    };
    render(
      <RequestList {...props} items={[...items]} search="stripe" searchResults={searchResults} />,
    );
    expect(screen.getByText(/found in body, headers/)).toBeTruthy();
    expect(screen.getByText('/elsewhere')).toBeTruthy();
    expect(screen.getByText('/hooks/stripe')).toBeTruthy();
    expect(screen.queryByText(/found in path/)).toBeNull();
    expect(screen.queryByRole('button', { name: /GET/ })).toBeNull();
  });

  it('reports search progress, failure and truncation', () => {
    const base = { hits: new Map(), truncated: false };
    const { rerender } = render(
      <RequestList
        {...props}
        items={items}
        search="abc"
        searchResults={{ ...base, status: 'loading' }}
      />,
    );
    expect(screen.getByText(/Searching headers and bodies/)).toBeTruthy();
    rerender(
      <RequestList
        {...props}
        items={items}
        search="abc"
        searchResults={{ ...base, status: 'error' }}
      />,
    );
    expect(screen.getByText(/search is unavailable/)).toBeTruthy();
    rerender(
      <RequestList
        {...props}
        items={items}
        search="abc"
        searchResults={{ ...base, status: 'ready', truncated: true }}
      />,
    );
    expect(screen.getByText(/newest matches only/)).toBeTruthy();
  });

  it('shows the empty state, loading skeletons and the paused banner', () => {
    const { rerender } = render(<RequestList {...props} items={[]} />);
    expect(screen.getByText('No requests yet.')).toBeTruthy();
    rerender(<RequestList {...props} items={[]} loading />);
    expect(document.querySelector('[aria-busy="true"]')).toBeTruthy();
    const onPausedChange = vi.fn();
    rerender(
      <RequestList
        {...props}
        items={items}
        paused
        pendingCount={3}
        onPausedChange={onPausedChange}
      />,
    );
    fireEvent.click(screen.getByText(/3 new requests while paused/));
    expect(onPausedChange).toHaveBeenCalledWith(false);
  });
});
