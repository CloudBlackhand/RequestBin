import { listRequestsQuerySchema, type SharedBinResponse } from '@requestbin/shared';
import type { FastifyInstance } from 'fastify';
import { errors } from '../../lib/errors';
import type { RequestQueryService } from '../requests/request-query-service';
import type { BinRecord, BinStore } from '../storage/types';
import { resolveShare } from './shares';

type ShareAccessParams = { Params: { token: string } };
type ShareRequestParams = { Params: { token: string; requestId: string } };

export interface ShareRoutesOptions {
  store: BinStore;
  queries: RequestQueryService;
  now: () => Date;
}

/** A share reads exactly what a redacted owner read shows, and never anything else. */
function assertBinLive(bin: BinRecord | null, now: Date): BinRecord {
  if (!bin) throw errors.shareInvalid();
  if (bin.deletedAt) throw errors.binDeleted();
  if (bin.expiresAt <= now) throw errors.binExpired();
  return bin;
}

/**
 * The public side of a share link. The token is the whole capability, in the URL because the
 * receiver has no account and no other credential — the dashboard link keeps it in the fragment,
 * and these routes are what the fragment-less API form resolves to.
 */
export async function shareRoutes(app: FastifyInstance, opts: ShareRoutesOptions) {
  const { store, queries, now } = opts;

  const resolve = async (token: string) => {
    const share = await resolveShare(store, token, now());
    const bin = assertBinLive(await store.getBin(share.binId), now());
    return { share, bin };
  };

  app.get<ShareAccessParams>('/api/v1/share/:token', async (req) => {
    const { share, bin } = await resolve(req.params.token);
    const body: SharedBinResponse = {
      bin: {
        id: bin.id,
        name: bin.name,
        createdAt: bin.createdAt.toISOString(),
        expiresAt: bin.expiresAt.toISOString(),
        requestCount: await store.countRequests(bin.id),
      },
      share: { expiresAt: share.expiresAt.toISOString() },
    };
    return body;
  });

  app.get<ShareAccessParams>('/api/v1/share/:token/requests', async (req) => {
    const { bin } = await resolve(req.params.token);
    const query = listRequestsQuerySchema.parse(req.query);
    return queries.list(bin.id, query);
  });

  app.get<ShareRequestParams>('/api/v1/share/:token/requests/:requestId', async (req) => {
    const { bin } = await resolve(req.params.token);
    // Always redacted: a share shows the shape of the webhook, never the secrets in it.
    return queries.detail(bin.id, req.params.requestId, true);
  });
}
