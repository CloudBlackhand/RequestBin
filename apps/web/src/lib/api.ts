import type {
  BinMetadata,
  BinResponse,
  BinResponseInput,
  CapturedRequestDetail,
  CreateBinResponse,
  RequestListResponse,
  SearchResponse,
} from '@requestbin/shared';

export const API_BASE_URL = (
  process.env.NEXT_PUBLIC_API_BASE_URL ?? 'http://localhost:3001'
).replace(/\/+$/, '');

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

async function request<T>(path: string, init: RequestInit & { token?: string } = {}): Promise<T> {
  const { token, headers, ...rest } = init;
  let res: Response;
  try {
    res = await fetch(`${API_BASE_URL}${path}`, {
      ...rest,
      headers: {
        ...(rest.body ? { 'content-type': 'application/json' } : {}),
        ...(token ? { authorization: `Bearer ${token}` } : {}),
        ...headers,
      },
    });
  } catch {
    throw new ApiError(0, 'NETWORK_ERROR', 'Could not reach the RequestBin API.');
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

export const api = {
  createBin: (input: { name?: string; ttlSeconds?: number }) =>
    request<CreateBinResponse>('/api/v1/bins', { method: 'POST', body: JSON.stringify(input) }),
  getBin: (id: string, token: string) => request<BinMetadata>(`/api/v1/bins/${id}`, { token }),
  deleteBin: (id: string, token: string) =>
    request<void>(`/api/v1/bins/${id}`, { method: 'DELETE', token }),
  listRequests: (id: string, token: string, opts: { limit?: number; cursor?: string } = {}) => {
    const q = new URLSearchParams();
    if (opts.limit) q.set('limit', String(opts.limit));
    if (opts.cursor) q.set('cursor', opts.cursor);
    return request<RequestListResponse>(`/api/v1/bins/${id}/requests?${q}`, { token });
  },
  searchRequests: (id: string, token: string, q: string, limit = 100) =>
    request<SearchResponse>(
      `/api/v1/bins/${id}/search?${new URLSearchParams({ q, limit: String(limit) })}`,
      { token },
    ),
  getRequest: (id: string, requestId: string, token: string, redact = true) =>
    request<CapturedRequestDetail>(
      `/api/v1/bins/${id}/requests/${requestId}?redact=${redact ? 'true' : 'false'}`,
      { token },
    ),
  setResponse: (id: string, token: string, input: BinResponseInput) =>
    request<BinResponse>(`/api/v1/bins/${id}/response`, {
      method: 'PUT',
      body: JSON.stringify(input),
      token,
    }),
  resetResponse: (id: string, token: string) =>
    request<void>(`/api/v1/bins/${id}/response`, { method: 'DELETE', token }),
  clearRequests: (id: string, token: string) =>
    request<void>(`/api/v1/bins/${id}/requests`, { method: 'DELETE', token }),
};
