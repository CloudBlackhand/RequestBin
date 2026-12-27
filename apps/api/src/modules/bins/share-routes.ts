import { listRequestsQuerySchema, type SharedBinResponse } from '@requestbin/shared';
import type { FastifyInstance } from 'fastify';
import { errors } from '../../lib/errors';
import { parseBearerToken } from '../../lib/security';
import type { RequestQueryService } from '../requests/request-query-service';
import type { BinRecord, BinStore } from '../storage/types';
import { resolveShare } from './shares';

type ShareRequestParams = { Params: { requestId: string } };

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
 * The public side of a share link. The token is the whole capability, and it travels in the
 * Authorization header like every other credential: URLs end up in reverse-proxy access logs,
 * and a share link leaked there would be a live read credential. The dashboard link keeps the
 * token in the fragment for the same reason. A missing token is indistinguishable from an
 * unknown one — there is nothing to probe.
 */
export async function shareRoutes(app: FastifyInstance, opts: ShareRoutesOptions) {
  const { store, queries, now } = opts;

  const resolve = async (authorizationHeader: string | undefined) => {
    const token = parseBearerToken(authorizationHeader);
    if (!token?.startsWith('rbsh_')) throw errors.shareInvalid();
    const share = await resolveShare(store, token, now());
    const bin = assertBinLive(await store.getBin(share.binId), now());
    return { share, bin };
  };

  app.get('/api/v1/share', async (req) => {
    const { share, bin } = await resolve(req.headers.authorization);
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

  app.get('/api/v1/share/requests', async (req) => {
    const { bin } = await resolve(req.headers.authorization);
    const query = listRequestsQuerySchema.parse(req.query);
    return queries.list(bin.id, query);
  });

  app.get<ShareRequestParams>('/api/v1/share/requests/:requestId', async (req) => {
    const { bin } = await resolve(req.headers.authorization);
    // Always redacted: a share shows the shape of the webhook, never the secrets in it.
    return queries.detail(bin.id, req.params.requestId, true);
  });
}
