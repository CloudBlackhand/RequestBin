import type {
  BinMetadata,
  WorkspaceSearchResponse,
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
  createBin: (
    input: { name?: string; ttlSeconds?: number; workspaceId?: string },
    token?: string,
  ) =>
    request<CreateBinResponse>('/api/v1/bins', {
      method: 'POST',
      body: JSON.stringify(input),
      ...(token ? { token } : {}),
    }),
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

export interface AuthConfig {
  mode: 'off' | 'optional' | 'required';
  registrationOpen: boolean;
}

export interface SignedIn {
  token: string;
  expiresAt: string;
  user: { id: string; email: string; name: string };
}

export interface Workspace {
  id: string;
  name: string;
  retentionSeconds: number | null;
  createdAt: string;
  role: 'viewer' | 'member' | 'admin' | 'owner';
}

export interface Member {
  userId: string;
  email: string;
  name: string;
  role: Workspace['role'];
  joinedAt: string;
}

export interface Invite {
  id: string;
  role: Workspace['role'];
  email: string | null;
  createdBy: string;
  createdAt: string;
  expiresAt: string;
}

export interface InvitePreview {
  workspaceName: string;
  role: Workspace['role'];
  email: string | null;
  inviterName: string | null;
}

export interface ApiKey {
  id: string;
  name: string;
  role: 'viewer' | 'member';
  createdBy: string | null;
  createdAt: string;
  expiresAt: string | null;
  revokedAt: string | null;
}

export interface AuditEntry {
  id: string;
  actorType: 'user' | 'key';
  actorId: string;
  actorLabel: string;
  action: string;
  targetType: string | null;
  targetId: string | null;
  targetLabel: string | null;
  details: Record<string, unknown> | null;
  createdAt: string;
}

export interface WorkspaceBin {
  id: string;
  name: string | null;
  captureUrl: string;
  dashboardUrl: string;
  createdBy: string | null;
  createdAt: string;
  expiresAt: string;
  requestCount: number;
}

export interface BinShare {
  id: string;
  shareUrl: string;
  createdBy: string | null;
  createdAt: string;
  expiresAt: string;
  revokedAt: string | null;
}

export interface SharedBin {
  bin: {
    id: string;
    name: string | null;
    createdAt: string;
    expiresAt: string;
    requestCount: number;
  };
  share: { expiresAt: string };
}

export const auth = {
  config: () => request<AuthConfig>('/api/v1/auth/config'),
  register: (input: { email: string; name: string; password: string; inviteToken?: string }) =>
    request<SignedIn>('/api/v1/auth/register', { method: 'POST', body: JSON.stringify(input) }),
  login: (email: string, password: string) =>
    request<SignedIn>('/api/v1/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    }),
  logout: (token: string) => request<void>('/api/v1/auth/logout', { method: 'POST', token }),
  me: (token: string) => request<{ user: SignedIn['user'] }>('/api/v1/auth/me', { token }),
  changePassword: (token: string, currentPassword: string, newPassword: string) =>
    request<void>('/api/v1/auth/password', {
      method: 'POST',
      body: JSON.stringify({ currentPassword, newPassword }),
      token,
    }),
};

export const invites = {
  preview: (token: string) =>
    request<InvitePreview>('/api/v1/invites/preview', {
      method: 'POST',
      body: JSON.stringify({ token }),
    }),
  accept: (sessionToken: string, token: string) =>
    request<Workspace>('/api/v1/invites/accept', {
      method: 'POST',
      body: JSON.stringify({ token }),
      token: sessionToken,
    }),
};

export const workspaces = {
  list: (token: string) => request<{ items: Workspace[] }>('/api/v1/workspaces', { token }),
  create: (token: string, name: string) =>
    request<Workspace>('/api/v1/workspaces', {
      method: 'POST',
      body: JSON.stringify({ name }),
      token,
    }),
  get: (token: string, id: string) => request<Workspace>(`/api/v1/workspaces/${id}`, { token }),
  update: (token: string, id: string, input: { name?: string; retentionSeconds?: number | null }) =>
    request<Workspace>(`/api/v1/workspaces/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(input),
      token,
    }),
  remove: (token: string, id: string) =>
    request<void>(`/api/v1/workspaces/${id}`, { method: 'DELETE', token }),
  bins: (token: string, id: string) =>
    request<{ items: WorkspaceBin[] }>(`/api/v1/workspaces/${id}/bins`, { token }),
  search: (token: string, id: string, q: string, limit = 50) =>
    request<WorkspaceSearchResponse>(
      `/api/v1/workspaces/${id}/search?${new URLSearchParams({ q, limit: String(limit) })}`,
      { token },
    ),
  members: (token: string, id: string) =>
    request<{ items: Member[] }>(`/api/v1/workspaces/${id}/members`, { token }),
  changeRole: (token: string, id: string, userId: string, role: Workspace['role']) =>
    request<Member>(`/api/v1/workspaces/${id}/members/${userId}`, {
      method: 'PATCH',
      body: JSON.stringify({ role }),
      token,
    }),
  removeMember: (token: string, id: string, userId: string) =>
    request<void>(`/api/v1/workspaces/${id}/members/${userId}`, { method: 'DELETE', token }),
  invites: (token: string, id: string) =>
    request<{ items: Invite[] }>(`/api/v1/workspaces/${id}/invites`, { token }),
  invite: (token: string, id: string, input: { role: Workspace['role']; email?: string }) =>
    request<Invite & { token: string; link: string }>(`/api/v1/workspaces/${id}/invites`, {
      method: 'POST',
      body: JSON.stringify(input),
      token,
    }),
  revokeInvite: (token: string, id: string, inviteId: string) =>
    request<void>(`/api/v1/workspaces/${id}/invites/${inviteId}`, { method: 'DELETE', token }),
  keys: (token: string, id: string) =>
    request<{ items: ApiKey[] }>(`/api/v1/workspaces/${id}/keys`, { token }),
  createKey: (token: string, id: string, input: { name: string; role: 'viewer' | 'member' }) =>
    request<ApiKey & { token: string }>(`/api/v1/workspaces/${id}/keys`, {
      method: 'POST',
      body: JSON.stringify(input),
      token,
    }),
  revokeKey: (token: string, id: string, keyId: string) =>
    request<void>(`/api/v1/workspaces/${id}/keys/${keyId}`, { method: 'DELETE', token }),
  audit: (token: string, id: string, opts: { limit?: number; offset?: number } = {}) => {
    const q = new URLSearchParams();
    if (opts.limit) q.set('limit', String(opts.limit));
    if (opts.offset) q.set('offset', String(opts.offset));
    return request<{ items: AuditEntry[] }>(`/api/v1/workspaces/${id}/audit?${q}`, { token });
  },
};

export const shares = {
  create: (binId: string, token: string, ttlSeconds?: number) =>
    request<BinShare & { token: string }>(`/api/v1/bins/${binId}/shares`, {
      method: 'POST',
      body: JSON.stringify(ttlSeconds ? { ttlSeconds } : {}),
      token,
    }),
  list: (binId: string, token: string) =>
    request<{ items: BinShare[] }>(`/api/v1/bins/${binId}/shares`, { token }),
  revoke: (binId: string, token: string, shareId: string) =>
    request<void>(`/api/v1/bins/${binId}/shares/${shareId}`, { method: 'DELETE', token }),
  read: (shareToken: string) => request<SharedBin>('/api/v1/share', { token: shareToken }),
  requests: (shareToken: string, cursor?: string) => {
    const q = new URLSearchParams();
    if (cursor) q.set('cursor', cursor);
    return request<RequestListResponse>(`/api/v1/share/requests?${q}`, { token: shareToken });
  },
  request: (shareToken: string, requestId: string) =>
    request<CapturedRequestDetail>(`/api/v1/share/requests/${requestId}`, { token: shareToken }),
};
