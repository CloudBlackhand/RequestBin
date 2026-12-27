import { searchRequestsQuerySchema, WORKSPACE_ROLES } from '@requestbin/shared';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { errors } from '../../lib/errors';
import { parseBearerToken } from '../../lib/security';
import type { AuthService } from '../auth/auth-service';
import type { BinService } from '../bins/bin-service';
import { matchRequest } from '../requests/search';
import { toSummary } from '../requests/serializers';
import type { BinStore } from '../storage/types';
import {
  MAX_API_KEY_TTL_SECONDS,
  MAX_INVITE_TTL_SECONDS,
  type WorkspaceService,
} from './workspace-service';

const name = z.string().trim().min(1).max(80);
const role = z.enum(WORKSPACE_ROLES);
const token = z.string().min(1).max(200);

const createSchema = z.object({ name });
const renameSchema = z.object({
  name: name.optional(),
  retentionSeconds: z
    .number()
    .int()
    .min(3600)
    .max(10 * 365 * 86_400)
    .nullable()
    .optional(),
});
const roleSchema = z.object({ role });
const inviteSchema = z.object({
  role,
  email: z.email().max(254).optional(),
  ttlSeconds: z.number().int().min(60).max(MAX_INVITE_TTL_SECONDS).optional(),
});
const tokenSchema = z.object({ token });
const keySchema = z.object({
  name,
  role: z.enum(['viewer', 'member']),
  ttlSeconds: z.number().int().min(60).max(MAX_API_KEY_TTL_SECONDS).optional(),
});
const listBinsQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(50),
  offset: z.coerce.number().int().min(0).default(0),
});

type WorkspaceParams = { Params: { workspaceId: string } };
type MemberParams = { Params: { workspaceId: string; userId: string } };
type InviteParams = { Params: { workspaceId: string; inviteId: string } };
type KeyParams = { Params: { workspaceId: string; keyId: string } };

export interface WorkspaceRoutesOptions {
  auth: AuthService;
  workspaces: WorkspaceService;
  bins: BinService;
  store: BinStore;
}

export async function workspaceRoutes(app: FastifyInstance, opts: WorkspaceRoutesOptions) {
  const { auth, workspaces, bins, store } = opts;
  const who = async (header: string | undefined) => (await auth.requireSession(header)).user;

  /**
   * Bin listings also answer to API keys: a key of this exact workspace reads at its role.
   * Everything else in this file stays session-only, so a key can never manage people or keys.
   */
  const viewerOf = async (header: string | undefined, workspaceId: string) => {
    const token = parseBearerToken(header);
    if (token?.startsWith('rbk_')) {
      // An unusable key is a bad credential; a key of another workspace is a non-member.
      const key = await workspaces.usableKey(token);
      if (!key) throw errors.signInRequired();
      if (key.workspaceId !== workspaceId) throw errors.workspaceNotFound();
      return;
    }
    const user = await who(header);
    await workspaces.requireRole(user.id, workspaceId, 'viewer');
  };

  app.get('/api/v1/workspaces', async (req) => ({
    items: await workspaces.list(await who(req.headers.authorization)),
  }));

  app.post('/api/v1/workspaces', async (req, reply) => {
    const user = await who(req.headers.authorization);
    const { name: workspaceName } = createSchema.parse(req.body);
    return reply.code(201).send(await workspaces.create(user, workspaceName));
  });

  app.get<WorkspaceParams>('/api/v1/workspaces/:workspaceId', async (req) =>
    workspaces.get(await who(req.headers.authorization), req.params.workspaceId),
  );

  app.patch<WorkspaceParams>('/api/v1/workspaces/:workspaceId', async (req) => {
    const user = await who(req.headers.authorization);
    const { name: workspaceName, retentionSeconds } = renameSchema.parse(req.body);
    if (workspaceName !== undefined) {
      await workspaces.rename(user, req.params.workspaceId, workspaceName);
    }
    if (retentionSeconds !== undefined) {
      await workspaces.setRetention(user, req.params.workspaceId, retentionSeconds);
    }
    return workspaces.get(user, req.params.workspaceId);
  });

  /**
   * Searches every bin of the workspace, newest bins first and newest requests first, stopping
   * once `limit` hits are found. The matcher is the same one a single-bin search uses, so the
   * same rule holds: credential header values and binary bodies are never searched.
   */
  app.get<WorkspaceParams>('/api/v1/workspaces/:workspaceId/search', async (req) => {
    await viewerOf(req.headers.authorization, req.params.workspaceId);
    const { q, limit } = searchRequestsQuerySchema.parse(req.query);
    const needle = q.toLowerCase();
    const items = [];
    let truncated = false;
    let offset = 0;
    outer: while (true) {
      const page = await store.listWorkspaceBins(req.params.workspaceId, { limit: 100, offset });
      if (page.length === 0) break;
      offset += page.length;
      for (const bin of page) {
        let beforeId: string | undefined;
        do {
          const batch = await store.listRequests(bin.id, { limit: 100, beforeId });
          for (const record of batch.items) {
            const matches = matchRequest(record, needle);
            if (matches.length === 0) continue;
            if (items.length === limit) {
              truncated = true;
              break outer;
            }
            items.push({ ...toSummary(record), matches, binId: bin.id, binName: bin.name });
          }
          beforeId = batch.nextAfterId ?? undefined;
        } while (beforeId);
      }
      if (page.length < 100) break;
    }
    return { items, truncated };
  });

  app.get<WorkspaceParams>('/api/v1/workspaces/:workspaceId/audit', async (req) => {
    const user = await who(req.headers.authorization);
    const { limit, offset } = listBinsQuerySchema.parse(req.query);
    return { items: await workspaces.auditLog(user, req.params.workspaceId, { limit, offset }) };
  });

  app.delete<WorkspaceParams>('/api/v1/workspaces/:workspaceId', async (req, reply) => {
    await workspaces.remove(await who(req.headers.authorization), req.params.workspaceId);
    return reply.code(204).send();
  });

  app.get<WorkspaceParams>('/api/v1/workspaces/:workspaceId/bins', async (req) => {
    await viewerOf(req.headers.authorization, req.params.workspaceId);
    const { limit, offset } = listBinsQuerySchema.parse(req.query);
    const found = await store.listWorkspaceBins(req.params.workspaceId, { limit, offset });
    const items = await Promise.all(
      found.map(async (b) => ({
        id: b.id,
        name: b.name,
        captureUrl: bins.captureUrl(b.id),
        dashboardUrl: bins.dashboardUrl(b.id, null),
        createdBy: b.createdBy,
        createdAt: b.createdAt.toISOString(),
        expiresAt: b.expiresAt.toISOString(),
        requestCount: await store.countRequests(b.id),
      })),
    );
    return { items };
  });

  app.post<WorkspaceParams>('/api/v1/workspaces/:workspaceId/keys', async (req, reply) => {
    const user = await who(req.headers.authorization);
    const input = keySchema.parse(req.body);
    return reply.code(201).send(await workspaces.createKey(user, req.params.workspaceId, input));
  });

  app.get<WorkspaceParams>('/api/v1/workspaces/:workspaceId/keys', async (req) => ({
    items: await workspaces.listKeys(await who(req.headers.authorization), req.params.workspaceId),
  }));

  app.delete<KeyParams>('/api/v1/workspaces/:workspaceId/keys/:keyId', async (req, reply) => {
    await workspaces.revokeKey(
      await who(req.headers.authorization),
      req.params.workspaceId,
      req.params.keyId,
    );
    return reply.code(204).send();
  });

  app.get<WorkspaceParams>('/api/v1/workspaces/:workspaceId/members', async (req) => ({
    items: await workspaces.members(await who(req.headers.authorization), req.params.workspaceId),
  }));

  app.patch<MemberParams>('/api/v1/workspaces/:workspaceId/members/:userId', async (req) => {
    const user = await who(req.headers.authorization);
    const { role: newRole } = roleSchema.parse(req.body);
    return workspaces.changeRole(user, req.params.workspaceId, req.params.userId, newRole);
  });

  app.delete<MemberParams>(
    '/api/v1/workspaces/:workspaceId/members/:userId',
    async (req, reply) => {
      const user = await who(req.headers.authorization);
      await workspaces.removeMember(user, req.params.workspaceId, req.params.userId);
      return reply.code(204).send();
    },
  );

  app.get<WorkspaceParams>('/api/v1/workspaces/:workspaceId/invites', async (req) => ({
    items: await workspaces.pendingInvites(
      await who(req.headers.authorization),
      req.params.workspaceId,
    ),
  }));

  app.post<WorkspaceParams>('/api/v1/workspaces/:workspaceId/invites', async (req, reply) => {
    const user = await who(req.headers.authorization);
    const input = inviteSchema.parse(req.body);
    return reply.code(201).send(await workspaces.invite(user, req.params.workspaceId, input));
  });

  app.delete<InviteParams>(
    '/api/v1/workspaces/:workspaceId/invites/:inviteId',
    async (req, reply) => {
      const user = await who(req.headers.authorization);
      await workspaces.revokeInvite(user, req.params.workspaceId, req.params.inviteId);
      return reply.code(204).send();
    },
  );

  app.post('/api/v1/invites/preview', async (req) =>
    workspaces.previewInvite(tokenSchema.parse(req.body).token),
  );

  app.post('/api/v1/invites/accept', async (req) => {
    const user = await who(req.headers.authorization);
    return workspaces.acceptInvite(user, tokenSchema.parse(req.body).token);
  });
}
