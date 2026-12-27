import { ApiClient, ApiError } from './client';
import { DEFAULT_API_URL, UsageError, type Io } from './context';
import type { BinStore } from './store';

export interface CommonValues {
  bin?: string;
  token?: string;
  api?: string;
}

export const COMMON_OPTIONS = {
  bin: { type: 'string' },
  token: { type: 'string' },
  api: { type: 'string' },
} as const;

export interface Resolved {
  client: ApiClient;
  binId: string;
  token: string;
  captureUrl: string;
}

/** Works out which bin, token and server a command targets, from flags, environment and saved bins. */
export async function resolveBin(
  values: CommonValues,
  positionalBin: string | undefined,
  io: Io,
  store: BinStore,
): Promise<Resolved> {
  const binId = positionalBin ?? values.bin ?? (await store.latest())?.id;
  if (!binId) {
    throw new UsageError('No bin selected. Run `requestbin create` first, or pass a bin id.');
  }
  const stored = await store.get(binId);
  const apiUrl = (
    values.api ??
    io.env.REQUESTBIN_API_URL ??
    stored?.apiUrl ??
    DEFAULT_API_URL
  ).replace(/\/+$/, '');
  const token = values.token ?? io.env.REQUESTBIN_TOKEN ?? stored?.token;
  if (!token) {
    throw new UsageError(
      `No credential for ${binId}. Pass --token or set REQUESTBIN_TOKEN — a management token (mgt_...) or a workspace API key (rbk_...). Bins made with \`requestbin create\` are remembered.`,
    );
  }
  return {
    client: new ApiClient(apiUrl),
    binId,
    token,
    captureUrl: stored?.captureUrl ?? `${apiUrl}/b/${binId}`,
  };
}

/** Accepts a request id or the keyword `latest`. */
export async function resolveRequestId(input: string, r: Resolved): Promise<string> {
  if (input !== 'latest') return input;
  const page = await r.client.listRequests(r.binId, r.token, 1);
  const first = page.items[0];
  if (!first)
    throw new ApiError(404, 'REQUEST_NOT_FOUND', 'This bin has not captured any request yet.');
  return first.id;
}
