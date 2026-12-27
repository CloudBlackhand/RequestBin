import { randomUUID } from 'node:crypto';
import Fastify, {
  type FastifyError,
  type FastifyInstance,
  type FastifyServerOptions,
} from 'fastify';
import { ZodError } from 'zod';
import type { Config } from './config';
import { AppError, errors } from './lib/errors';
import { RateLimiter } from './lib/rate-limiter';
import { createRequestIdFactory } from './lib/security';
import { binRoutes } from './modules/bins/bin-routes';
import { shareRoutes } from './modules/bins/share-routes';
import { BinService, type Clock } from './modules/bins/bin-service';
import { captureRoutes } from './modules/capture/capture-routes';
import { CaptureService } from './modules/capture/capture-service';
import { RequestQueryService } from './modules/requests/request-query-service';
import { linkBus, type NotifyChannel } from './modules/realtime/distributed-bus';
import { EventBus } from './modules/realtime/events';
import { toSummary } from './modules/requests/serializers';
import { sseRoutes } from './modules/realtime/sse-routes';
import { InMemoryStore } from './modules/storage/in-memory-store';
import { InMemoryTeamStore } from './modules/storage/in-memory-team-store';
import type { TeamStore } from './modules/storage/team-types';
import type { BinStore } from './modules/storage/types';
import { authRoutes } from './modules/auth/auth-routes';
import { AuthService } from './modules/auth/auth-service';
import { workspaceRoutes } from './modules/workspaces/workspace-routes';
import { WorkspaceService } from './modules/workspaces/workspace-service';

const MANAGEMENT_BODY_LIMIT_BYTES = 64 * 1024;

export interface BuildAppOptions {
  config: Config;
  store?: BinStore;
  /** Accounts and sessions. Used only when `AUTH_MODE` is not `off`. */
  teamStore?: TeamStore;
  clock?: Clock;
  logger?: FastifyServerOptions['logger'];
  /** Send structured logs to a stream instead of stdout (used by tests). */
  logStream?: NodeJS.WritableStream;
  /** Shared by every API instance. When set, realtime events reach streams held by other instances. */
  notify?: NotifyChannel;
  /** Observes every registered route (used to keep the OpenAPI document honest). */
  onRoute?: (route: { method: string | string[]; url: string }) => void;
}

function errorBody(code: string, message: string) {
  return { error: { code, message } };
}

export async function buildApp(options: BuildAppOptions): Promise<FastifyInstance> {
  const { config } = options;
  const clock = options.clock ?? (() => new Date());
  const store = options.store ?? new InMemoryStore();
  const teamStore = options.teamStore ?? new InMemoryTeamStore();

  const requestTimeoutMs = config.REQUEST_TIMEOUT_SECONDS * 1000;

  const app = Fastify({
    logger: options.logger ?? {
      level: config.NODE_ENV === 'test' && !options.logStream ? 'silent' : 'info',
      ...(options.logStream && { stream: options.logStream }),
      serializers: {
        req: (req) => ({ method: req.method, route: req.routeOptions?.url }),
      },
    },
    trustProxy: config.TRUST_PROXY,
    bodyLimit: MANAGEMENT_BODY_LIMIT_BYTES,
    exposeHeadRoutes: false,
    // Fastify leaves Node's request timeout at 0 (off), so a client that stalls mid-body would hold a
    // socket forever. Node also ignores requestTimeout unless headersTimeout is not larger than it,
    // and only checks every 30 s by default, so all three are set together.
    requestTimeout: requestTimeoutMs,
    http: {
      maxHeaderSize: config.MAX_HEADER_BYTES,
      headersTimeout: Math.min(60_000, requestTimeoutMs),
      connectionsCheckingInterval: Math.min(requestTimeoutMs / 2, 5000),
    },
  });
  app.server.maxHeadersCount = config.MAX_HEADER_COUNT + 1;
  const parseJson = app.getDefaultJsonParser('error', 'error');
  app.addContentTypeParser('application/json', { parseAs: 'string' }, (req, body, done) =>
    body === '' ? done(null, undefined) : parseJson(req, body as string, done),
  );
  if (options.onRoute)
    app.addHook('onRoute', (r) => options.onRoute!({ method: r.method, url: r.url }));

  const allowedOrigins = new Set(
    config.CORS_ALLOWED_ORIGINS ?? [new URL(config.PUBLIC_BASE_URL).origin],
  );
  const corsHeaders = (origin: string | undefined): Record<string, string> =>
    origin && allowedOrigins.has(origin)
      ? {
          'access-control-allow-origin': origin,
          'access-control-expose-headers': 'retry-after',
          vary: 'Origin',
        }
      : { vary: 'Origin' };

  app.addHook('onRequest', async (req, reply) => {
    if (!req.url.startsWith('/api/')) return;
    for (const [k, v] of Object.entries(corsHeaders(req.headers.origin))) reply.header(k, v);
    if (req.method === 'OPTIONS') {
      reply
        .header('access-control-allow-methods', 'GET, POST, PUT, DELETE, OPTIONS')
        .header('access-control-allow-headers', 'authorization, content-type')
        .header('access-control-max-age', '600')
        .code(204)
        .send();
      return reply;
    }
  });

  let limitAccount: (key: string) => void = () => undefined;
  if (config.RATE_LIMIT_ENABLED) {
    const windowMs = config.RATE_LIMIT_WINDOW_SECONDS * 1000;
    const nowMs = () => clock().getTime();
    const perBin = new RateLimiter(config.RATE_LIMIT_MAX_REQUESTS, windowMs, nowMs);
    const captureIp = new RateLimiter(config.RATE_LIMIT_IP_MAX_REQUESTS, windowMs, nowMs);
    const createBin = new RateLimiter(config.RATE_LIMIT_BIN_CREATE_MAX, windowMs, nowMs);
    const management = new RateLimiter(config.RATE_LIMIT_MANAGEMENT_MAX, windowMs, nowMs);
    const authIp = new RateLimiter(config.RATE_LIMIT_AUTH_MAX, windowMs, nowMs);
    const loginAccount = new RateLimiter(config.RATE_LIMIT_LOGIN_ACCOUNT_MAX, windowMs, nowMs);
    const enforce = (limiter: RateLimiter, key: string) => {
      const decision = limiter.hit(key);
      if (!decision.allowed) throw errors.rateLimited(decision.retryAfterSeconds);
    };
    limitAccount = (key) => enforce(loginAccount, key);

    app.addHook('onRequest', async (req) => {
      const path = req.url.split('?')[0] ?? '';
      if (path === '/health') return;
      if (path.startsWith('/b/')) {
        enforce(captureIp, req.ip);
        enforce(perBin, path.split('/')[2] ?? '');
      } else if (path.startsWith('/api/')) {
        enforce(management, req.ip);
        if (req.method === 'POST' && path === '/api/v1/bins') enforce(createBin, req.ip);
        const signingIn =
          path === '/api/v1/auth/login' ||
          path === '/api/v1/auth/register' ||
          path === '/api/v1/invites/preview' ||
          path === '/api/v1/invites/accept';
        if (req.method === 'POST' && signingIn) enforce(authIp, req.ip);
      }
    });
  }

  app.addHook('onSend', async (_req, reply) => {
    reply.header('x-content-type-options', 'nosniff');
    reply.header('cache-control', 'no-store');
  });

  app.setErrorHandler((err: FastifyError | AppError | ZodError, req, reply) => {
    if (err instanceof AppError) {
      if (err.retryAfterSeconds) reply.header('retry-after', String(err.retryAfterSeconds));
      return reply.code(err.statusCode).send(errorBody(err.code, err.message));
    }
    if (err instanceof ZodError) {
      const message = err.issues
        .map((i) => `${i.path.join('.') || 'body'}: ${i.message}`)
        .join('; ');
      return reply.code(400).send(errorBody('INVALID_REQUEST', message));
    }
    const status = 'statusCode' in err ? err.statusCode : undefined;
    if (status === 413) {
      const e = errors.payloadTooLarge();
      return reply.code(e.statusCode).send(errorBody(e.code, e.message));
    }
    if (status && status >= 400 && status < 500) {
      return reply.code(status).send(errorBody('INVALID_REQUEST', 'The request is invalid.'));
    }
    req.log.error({ err: { name: err.name, message: err.message } }, 'unhandled error');
    const e = errors.internal();
    return reply.code(e.statusCode).send(errorBody(e.code, e.message));
  });

  app.setNotFoundHandler((_req, reply) =>
    reply.code(404).send(errorBody('NOT_FOUND', 'Route not found.')),
  );

  const auth = config.AUTH_MODE === 'off' ? undefined : new AuthService(teamStore, config, clock);
  const access = auth ? { auth, team: teamStore } : undefined;
  const bins = new BinService(store, config, clock, access);
  const queries = new RequestQueryService(store);
  const bus = new EventBus();
  if (options.notify) {
    const stopLink = await linkBus(bus, options.notify, {
      instanceId: randomUUID(),
      resolveSummary: async (binId, requestId) => {
        const record = await store.getRequest(binId, requestId);
        return record ? toSummary(record) : null;
      },
      onError: (err, what) =>
        app.log.warn(
          {
            what,
            err: err instanceof Error ? err.message.replace(/\b\w+:\/\/\S+/g, '[url]') : 'unknown',
          },
          'realtime link error',
        ),
    });
    app.addHook('onClose', stopLink);
  }
  const capture = new CaptureService(store, config, createRequestIdFactory(), clock, bus);

  app.get('/health', async () => ({ status: 'ok' }));
  if (auth) {
    await app.register(authRoutes, { auth, config, limitAccount });
    const workspaces = new WorkspaceService(teamStore, config, clock, async (workspaceId) => {
      for (const binId of await store.deleteWorkspaceBins(workspaceId)) {
        bus.publish(binId, { type: 'deleted' });
      }
    });
    await app.register(workspaceRoutes, { auth, workspaces, bins, store });
  }
  await app.register(binRoutes, { bins, queries, store, bus, config, access });
  await app.register(shareRoutes, { store, queries, now: clock });
  await app.register(sseRoutes, {
    bins,
    bus,
    clock,
    heartbeatMs: config.SSE_HEARTBEAT_SECONDS * 1000,
    maxBufferedBytes: config.SSE_MAX_BUFFERED_BYTES,
    corsHeaders,
  });
  await app.register(captureRoutes, { config, bins, capture });

  return app;
}
