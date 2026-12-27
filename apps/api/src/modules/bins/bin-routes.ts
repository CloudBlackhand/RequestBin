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
import type { EventBus } from '../realtime/events';
import type { RequestQueryService } from '../requests/request-query-service';
import type { BinStore } from '../storage/types';
import type { BinService } from './bin-service';

export interface BinRoutesOptions {
  bins: BinService;
  queries: RequestQueryService;
  store: BinStore;
  bus: EventBus;
}

/** A 64 KB body can grow up to six times when every byte is JSON-escaped. */
const RESPONSE_BODY_LIMIT_BYTES = 512 * 1024;

type BinParams = { Params: { binId: string } };
type RequestParams = { Params: { binId: string; requestId: string } };

const detailQuerySchema = z.object({
  redact: z
    .enum(['true', 'false'])
    .default('true')
    .transform((v) => v === 'true'),
});

export async function binRoutes(app: FastifyInstance, opts: BinRoutesOptions) {
  const { bins, queries, store, bus } = opts;
  const authorize = (req: FastifyRequest<BinParams>) =>
    bins.authorize(req.params.binId, req.headers.authorization);

  app.post('/api/v1/bins', async (req, reply) => {
    const input = createBinInputSchema.parse(req.body ?? {});
    const { bin, token } = await bins.create(input);
    const body: CreateBinResponse = {
      id: bin.id,
      name: bin.name,
      captureUrl: bins.captureUrl(bin.id),
      dashboardUrl: bins.dashboardUrl(bin.id, token),
      managementToken: token,
      createdAt: bin.createdAt.toISOString(),
      expiresAt: bin.expiresAt.toISOString(),
    };
    return reply.code(201).send(body);
  });

  app.get<BinParams>('/api/v1/bins/:binId', async (req) => {
    const bin = await authorize(req);
    const body: BinMetadata = {
      id: bin.id,
      name: bin.name,
      captureUrl: bins.captureUrl(bin.id),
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
      const bin = await authorize(req);
      const response = binResponseSchema.parse(req.body ?? {});
      await bins.setResponse(bin.id, response);
      return response;
    },
  );

  app.delete<BinParams>('/api/v1/bins/:binId/response', async (req, reply) => {
    const bin = await authorize(req);
    await bins.setResponse(bin.id, null);
    return reply.code(204).send();
  });

  app.delete<BinParams>('/api/v1/bins/:binId', async (req, reply) => {
    const bin = await authorize(req);
    await bins.delete(bin.id);
    bus.publish(bin.id, { type: 'deleted' });
    return reply.code(204).send();
  });

  app.get<BinParams>('/api/v1/bins/:binId/requests', async (req) => {
    const bin = await authorize(req);
    const query = listRequestsQuerySchema.parse(req.query);
    return queries.list(bin.id, query);
  });

  app.delete<BinParams>('/api/v1/bins/:binId/requests', async (req, reply) => {
    const bin = await authorize(req);
    await store.clearRequests(bin.id);
    bus.publish(bin.id, { type: 'cleared' });
    return reply.code(204).send();
  });

  app.get<BinParams>('/api/v1/bins/:binId/search', async (req) => {
    const bin = await authorize(req);
    const { q, limit } = searchRequestsQuerySchema.parse(req.query);
    return queries.search(bin.id, q, limit);
  });

  app.get<RequestParams>('/api/v1/bins/:binId/requests/:requestId', async (req) => {
    const bin = await authorize(req);
    const { redact } = detailQuerySchema.parse(req.query);
    return queries.detail(bin.id, req.params.requestId, redact);
  });
}
