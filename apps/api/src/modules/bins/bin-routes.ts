import {
  binResponseSchema,
  createBinInputSchema,
  listRequestsQuerySchema,
  searchRequestsQuerySchema,
  roleAtLeast,
  type BinMetadata,
  type CreateBinResponse,
} from '@requestbin/shared';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { Config } from '../../config';
import { errors } from '../../lib/errors';
import type { EventBus } from '../realtime/events';
import type { RequestQueryService } from '../requests/request-query-service';
import type { BinStore } from '../storage/types';
import type { BinAccess, BinService, Need } from './bin-service';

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

type BinParams = { Params: { binId: string } };
type RequestParams = { Params: { binId: string; requestId: string } };

const detailQuerySchema = z.object({
  redact: z
    .enum(['true', 'false'])
    .default('true')
    .transform((v) => v === 'true'),
});

export async function binRoutes(app: FastifyInstance, opts: BinRoutesOptions) {
  const { bins, queries, store, bus, config, access } = opts;
  const authorize = (req: FastifyRequest<BinParams>, need: Need) =>
    bins.authorize(req.params.binId, req.headers.authorization, need);

  /** Who owns a new bin: nobody (an anonymous bin) or a member of a workspace. */
  async function owner(req: FastifyRequest, requested: string | undefined) {
    if (!access) {
      if (requested) throw errors.invalidRequest('Accounts are not enabled on this install.');
      return undefined;
    }
    const session = await access.auth.authenticate(req.headers.authorization);
    if (!requested && config.AUTH_MODE !== 'required') return undefined;
    if (!session) throw errors.signInRequired();
    let workspaceId = requested;
    if (!workspaceId) {
      const mine = await access.team.listWorkspacesForUser(session.user.id);
      if (mine.length !== 1) {
        throw errors.invalidRequest(
          'workspaceId is required: say which workspace the bin belongs to.',
        );
      }
      workspaceId = mine[0]!.workspace.id;
    }
    const role = await access.team.getRole(workspaceId, session.user.id);
    if (!role) throw errors.workspaceNotFound();
    if (!roleAtLeast(role, 'member')) throw errors.forbidden();
    return { workspaceId, userId: session.user.id };
  }

  app.post('/api/v1/bins', async (req, reply) => {
    const { workspaceId, ...input } = createBinInputSchema.parse(req.body ?? {});
    const { bin, token } = await bins.create(input, await owner(req, workspaceId));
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
    const bin = await authorize(req, 'read');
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
      const bin = await authorize(req, 'write');
      const response = binResponseSchema.parse(req.body ?? {});
      await bins.setResponse(bin.id, response);
      return response;
    },
  );

  app.delete<BinParams>('/api/v1/bins/:binId/response', async (req, reply) => {
    const bin = await authorize(req, 'write');
    await bins.setResponse(bin.id, null);
    return reply.code(204).send();
  });

  app.delete<BinParams>('/api/v1/bins/:binId', async (req, reply) => {
    const bin = await authorize(req, 'write');
    await bins.delete(bin.id);
    bus.publish(bin.id, { type: 'deleted' });
    return reply.code(204).send();
  });

  app.get<BinParams>('/api/v1/bins/:binId/requests', async (req) => {
    const bin = await authorize(req, 'read');
    const query = listRequestsQuerySchema.parse(req.query);
    return queries.list(bin.id, query);
  });

  app.delete<BinParams>('/api/v1/bins/:binId/requests', async (req, reply) => {
    const bin = await authorize(req, 'write');
    await store.clearRequests(bin.id);
    bus.publish(bin.id, { type: 'cleared' });
    return reply.code(204).send();
  });

  app.get<BinParams>('/api/v1/bins/:binId/search', async (req) => {
    const bin = await authorize(req, 'read');
    const { q, limit } = searchRequestsQuerySchema.parse(req.query);
    return queries.search(bin.id, q, limit);
  });

  app.get<RequestParams>('/api/v1/bins/:binId/requests/:requestId', async (req) => {
    const bin = await authorize(req, 'read');
    const { redact } = detailQuerySchema.parse(req.query);
    return queries.detail(bin.id, req.params.requestId, redact);
  });
}
