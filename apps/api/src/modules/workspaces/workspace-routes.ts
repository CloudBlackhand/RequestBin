import { WORKSPACE_ROLES } from '@requestbin/shared';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AuthService } from '../auth/auth-service';
import type { BinService } from '../bins/bin-service';
import type { BinStore } from '../storage/types';
import { MAX_INVITE_TTL_SECONDS, type WorkspaceService } from './workspace-service';

const name = z.string().trim().min(1).max(80);
const role = z.enum(WORKSPACE_ROLES);
const token = z.string().min(1).max(200);

const createSchema = z.object({ name });
const renameSchema = z.object({ name });
const roleSchema = z.object({ role });
const inviteSchema = z.object({
  role,
  email: z.email().max(254).optional(),
  ttlSeconds: z.number().int().min(60).max(MAX_INVITE_TTL_SECONDS).optional(),
});
const tokenSchema = z.object({ token });
const listBinsQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(50),
  offset: z.coerce.number().int().min(0).default(0),
});

type WorkspaceParams = { Params: { workspaceId: string } };
type MemberParams = { Params: { workspaceId: string; userId: string } };
type InviteParams = { Params: { workspaceId: string; inviteId: string } };

export interface WorkspaceRoutesOptions {
  auth: AuthService;
  workspaces: WorkspaceService;
  bins: BinService;
  store: BinStore;
}

export async function workspaceRoutes(app: FastifyInstance, opts: WorkspaceRoutesOptions) {
  const { auth, workspaces, bins, store } = opts;
  const who = async (header: string | undefined) => (await auth.requireSession(header)).user;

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
    const { name: workspaceName } = renameSchema.parse(req.body);
    return workspaces.rename(user, req.params.workspaceId, workspaceName);
  });

  app.delete<WorkspaceParams>('/api/v1/workspaces/:workspaceId', async (req, reply) => {
    await workspaces.remove(await who(req.headers.authorization), req.params.workspaceId);
    return reply.code(204).send();
  });

  app.get<WorkspaceParams>('/api/v1/workspaces/:workspaceId/bins', async (req) => {
    const user = await who(req.headers.authorization);
    await workspaces.requireRole(user.id, req.params.workspaceId, 'viewer');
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
