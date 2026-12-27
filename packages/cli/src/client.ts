import {
  openEventStream,
  pumpEventStream,
  type BinMetadata,
  type CapturedRequestDetail,
  type CreateBinResponse,
  type RequestListResponse,
  type StreamEvent,
} from '@requestbin/shared';

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }

  /** Statuses that will not fix themselves, so retrying is pointless. */
  get terminal(): boolean {
    return this.status === 401 || this.status === 404 || this.status === 410;
  }
}

export class ApiClient {
  constructor(
    readonly baseUrl: string,
    private readonly connectTimeoutMs = 30_000,
  ) {}

  private async call<T>(
    path: string,
    init: RequestInit & { token?: string; json?: unknown } = {},
  ): Promise<T> {
    const { token, json, headers, ...rest } = init;
    let res: Response;
    try {
      res = await fetch(`${this.baseUrl}${path}`, {
        ...rest,
        body: json === undefined ? rest.body : JSON.stringify(json),
        headers: {
          ...(json === undefined ? {} : { 'content-type': 'application/json' }),
          ...(token ? { authorization: `Bearer ${token}` } : {}),
          ...headers,
        },
      });
    } catch (err) {
      const reason = err instanceof Error && err.cause instanceof Error ? err.cause.message : '';
      throw new ApiError(
        0,
        'NETWORK_ERROR',
        `Could not reach ${this.baseUrl}${reason ? ` (${reason})` : ''}.`,
      );
    }
    if (res.status === 204) return undefined as T;
    const body: unknown = await res.json().catch(() => null);
    if (!res.ok) {
      const err = (body as { error?: { code?: string; message?: string } } | null)?.error;
      throw new ApiError(
        res.status,
        err?.code ?? 'UNKNOWN',
        err?.message ?? `Request failed (${res.status}).`,
      );
    }
    return body as T;
  }

  createBin(input: { name?: string; ttlSeconds?: number }) {
    return this.call<CreateBinResponse>('/api/v1/bins', { method: 'POST', json: input });
  }

  getBin(binId: string, token: string) {
    return this.call<BinMetadata>(`/api/v1/bins/${binId}`, { token });
  }

  listRequests(binId: string, token: string, limit = 50, cursor?: string) {
    const q = new URLSearchParams({ limit: String(limit) });
    if (cursor) q.set('cursor', cursor);
    return this.call<RequestListResponse>(`/api/v1/bins/${binId}/requests?${q}`, { token });
  }

  getRequest(binId: string, requestId: string, token: string, redact: boolean) {
    return this.call<CapturedRequestDetail>(
      `/api/v1/bins/${binId}/requests/${requestId}?redact=${redact}`,
      { token },
    );
  }

  /** Connects once and resolves when the stream ends. The token travels in a header, never in the URL. */
  async stream(
    binId: string,
    token: string,
    onEvent: (event: StreamEvent) => void,
    signal: AbortSignal,
  ): Promise<void> {
    const res = await openEventStream(
      `${this.baseUrl}/api/v1/bins/${binId}/events`,
      { headers: { authorization: `Bearer ${token}`, accept: 'text/event-stream' } },
      signal,
      this.connectTimeoutMs,
    );
    if (!res.ok || !res.body) {
      const body: unknown = await res.json().catch(() => null);
      const err = (body as { error?: { code?: string; message?: string } } | null)?.error;
      throw new ApiError(
        res.status,
        err?.code ?? 'UNKNOWN',
        err?.message ?? `Stream failed (${res.status}).`,
      );
    }
    await pumpEventStream(res.body, onEvent, signal);
  }
}
