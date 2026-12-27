import {
  binResponseSchema,
  createBinInputSchema,
  listRequestsQuerySchema,
  searchRequestsQuerySchema,
  type BinMetadata,
  type CreateBinResponse,
} from '@requestbin/shared';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { Config } from '../../config';
import { writeAudit } from '../audit/write';
import type { EventBus } from '../realtime/events';
import type { RequestQueryService } from '../requests/request-query-service';
import type { BinStore } from '../storage/types';
import type { BinAccess, BinService, Need } from './bin-service';
import { createShare, MAX_SHARE_TTL_SECONDS, revokeShare, shareView } from './shares';

export interface BinRoutesOptions {
  bins: BinService;
  queries: RequestQueryService;
  store: BinStore;
  bus: EventBus;
  config: Config;
  /** Present when accounts are on, so bins can belong to workspaces. */
  access?: BinAccess;
}

/** A 64 KB body can grow up to six times when every byte is JSON-escaped. */
const RESPONSE_BODY_LIMIT_BYTES = 512 * 1024;

const createShareSchema = z.object({
  ttlSeconds: z.number().int().min(60).max(MAX_SHARE_TTL_SECONDS).optional(),
});

type ShareParams = { Params: { binId: string; shareId: string } };

type BinParams = { Params: { binId: string } };
type RequestParams = { Params: { binId: string; requestId: string } };

const detailQuerySchema = z.object({
  redact: z
    .enum(['true', 'false'])
    .default('true')
    .transform((v) => v === 'true'),
});

export async function binRoutes(app: FastifyInstance, opts: BinRoutesOptions) {
  const { bins, queries, store, bus, access, config } = opts;
  const authorize = (req: FastifyRequest<BinParams>, need: Need) =>
    bins.authorize(req.params.binId, req.headers.authorization, need);

  app.post('/api/v1/bins', async (req, reply) => {
    const { workspaceId, ...input } = createBinInputSchema.parse(req.body ?? {});
    const owner = await bins.creationOwner(req.headers.authorization, workspaceId);
    const { bin, token } = await bins.create(input, owner);
    if (owner && access) {
      await writeAudit(access.team, bins.now(), {
        workspaceId: owner.workspaceId,
        actor: owner.actor,
        action: 'bin-created',
        targetType: 'bin',
        targetId: bin.id,
        targetLabel: bin.name,
      });
    }
    const body: CreateBinResponse = {
      id: bin.id,
      name: bin.name,
      captureUrl: bins.captureUrl(bin.id),
      dashboardUrl: bins.dashboardUrl(bin.id, token),
      managementToken: token,
      workspaceId: bin.workspaceId,
      createdAt: bin.createdAt.toISOString(),
      expiresAt: bin.expiresAt.toISOString(),
    };
    return reply.code(201).send(body);
  });

  app.get<BinParams>('/api/v1/bins/:binId', async (req) => {
    const { bin } = await authorize(req, 'read');
    const body: BinMetadata = {
      id: bin.id,
      name: bin.name,
      captureUrl: bins.captureUrl(bin.id),
      workspaceId: bin.workspaceId,
      createdAt: bin.createdAt.toISOString(),
      expiresAt: bin.expiresAt.toISOString(),
      requestCount: await store.countRequests(bin.id),
      response: bin.response,
    };
    return body;
  });

  app.put<BinParams>(
    '/api/v1/bins/:binId/response',
    { bodyLimit: RESPONSE_BODY_LIMIT_BYTES },
    async (req) => {
      const { bin } = await authorize(req, 'write');
      const response = binResponseSchema.parse(req.body ?? {});
      await bins.setResponse(bin.id, response);
      return response;
    },
  );

  app.delete<BinParams>('/api/v1/bins/:binId/response', async (req, reply) => {
    const { bin } = await authorize(req, 'write');
    await bins.setResponse(bin.id, null);
    return reply.code(204).send();
  });

  app.delete<BinParams>('/api/v1/bins/:binId', async (req, reply) => {
    const { bin, actor } = await authorize(req, 'write');
    await bins.delete(bin.id);
    if (bin.workspaceId && actor.type !== 'token' && access) {
      await writeAudit(access.team, bins.now(), {
        workspaceId: bin.workspaceId,
        actor,
        action: 'bin-deleted',
        targetType: 'bin',
        targetId: bin.id,
        targetLabel: bin.name,
      });
    }
    bus.publish(bin.id, { type: 'deleted' });
    return reply.code(204).send();
  });

  app.get<BinParams>('/api/v1/bins/:binId/requests', async (req) => {
    const { bin } = await authorize(req, 'read');
    const query = listRequestsQuerySchema.parse(req.query);
    return queries.list(bin.id, query);
  });

  app.delete<BinParams>('/api/v1/bins/:binId/requests', async (req, reply) => {
    const { bin, actor } = await authorize(req, 'write');
    await store.clearRequests(bin.id);
    if (bin.workspaceId && actor.type !== 'token' && access) {
      await writeAudit(access.team, bins.now(), {
        workspaceId: bin.workspaceId,
        actor,
        action: 'bin-cleared',
        targetType: 'bin',
        targetId: bin.id,
        targetLabel: bin.name,
      });
    }
    bus.publish(bin.id, { type: 'cleared' });
    return reply.code(204).send();
  });

  app.get<BinParams>('/api/v1/bins/:binId/search', async (req) => {
    const { bin } = await authorize(req, 'read');
    const { q, limit } = searchRequestsQuerySchema.parse(req.query);
    return queries.search(bin.id, q, limit);
  });

  app.get<RequestParams>('/api/v1/bins/:binId/requests/:requestId', async (req) => {
    const { bin } = await authorize(req, 'read');
    const { redact } = detailQuerySchema.parse(req.query);
    return queries.detail(bin.id, req.params.requestId, redact);
  });

  // Shares are a write-level decision: they expose the bin's content to whoever holds the link.
  app.post<BinParams>('/api/v1/bins/:binId/shares', async (req, reply) => {
    const { bin, actor } = await authorize(req, 'write');
    const { ttlSeconds } = createShareSchema.parse(req.body ?? {});
    const share = await createShare(
      store,
      access?.team ?? null,
      config,
      bins.now(),
      bin,
      actor.type === 'token' ? null : actor,
      ttlSeconds,
    );
    return reply.code(201).send(share);
  });

  app.get<BinParams>('/api/v1/bins/:binId/shares', async (req) => {
    const { bin } = await authorize(req, 'write');
    const items = (await store.listShares(bin.id)).map((share) => shareView(config, share, null));
    return { items };
  });

  app.delete<ShareParams>('/api/v1/bins/:binId/shares/:shareId', async (req, reply) => {
    const { bin, actor } = await authorize(req, 'write');
    await revokeShare(
      store,
      access?.team ?? null,
      bins.now(),
      bin,
      actor.type === 'token' ? null : actor,
      req.params.shareId,
    );
    return reply.code(204).send();
  });
}
