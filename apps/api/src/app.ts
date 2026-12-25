import Fastify, {
  type FastifyError,
  type FastifyInstance,
  type FastifyServerOptions,
} from 'fastify';
import { ZodError } from 'zod';
import type { Config } from './config';
import { AppError, errors } from './lib/errors';
import { createRequestIdFactory } from './lib/security';
import { binRoutes } from './modules/bins/bin-routes';
import { BinService, type Clock } from './modules/bins/bin-service';
import { captureRoutes } from './modules/capture/capture-routes';
import { CaptureService } from './modules/capture/capture-service';
import { RequestQueryService } from './modules/requests/request-query-service';
import { InMemoryStore } from './modules/storage/in-memory-store';
import type { BinStore } from './modules/storage/types';

const MANAGEMENT_BODY_LIMIT_BYTES = 64 * 1024;

export interface BuildAppOptions {
  config: Config;
  store?: BinStore;
  clock?: Clock;
  logger?: FastifyServerOptions['logger'];
}

function errorBody(code: string, message: string) {
  return { error: { code, message } };
}

export async function buildApp(options: BuildAppOptions): Promise<FastifyInstance> {
  const { config } = options;
  const clock = options.clock ?? (() => new Date());
  const store = options.store ?? new InMemoryStore();

  const app = Fastify({
    logger: options.logger ?? {
      level: config.NODE_ENV === 'test' ? 'silent' : 'info',
      serializers: {
        req: (req) => ({ method: req.method, route: req.routeOptions?.url }),
      },
    },
    trustProxy: config.TRUST_PROXY,
    bodyLimit: MANAGEMENT_BODY_LIMIT_BYTES,
    exposeHeadRoutes: false,
    http: { maxHeaderSize: config.MAX_HEADER_BYTES },
  });
  app.server.maxHeadersCount = config.MAX_HEADER_COUNT + 1;

  app.addHook('onSend', async (_req, reply) => {
    reply.header('x-content-type-options', 'nosniff');
    reply.header('cache-control', 'no-store');
  });

  app.setErrorHandler((err: FastifyError | AppError | ZodError, req, reply) => {
    if (err instanceof AppError) {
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

  const bins = new BinService(store, config, clock);
  const queries = new RequestQueryService(store);
  const capture = new CaptureService(store, config, createRequestIdFactory(), clock);

  app.get('/health', async () => ({ status: 'ok' }));
  await app.register(binRoutes, { bins, queries, store });
  await app.register(captureRoutes, { config, bins, capture });

  return app;
}
