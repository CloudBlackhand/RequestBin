import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { Config } from '../../config';
import { errors } from '../../lib/errors';
import type { BinService } from '../bins/bin-service';
import type { CaptureService } from './capture-service';

const CAPTURE_METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS', 'HEAD'] as const;

export interface CaptureRoutesOptions {
  config: Config;
  bins: BinService;
  capture: CaptureService;
}

export async function captureRoutes(app: FastifyInstance, opts: CaptureRoutesOptions) {
  const { config, bins, capture } = opts;

  app.removeAllContentTypeParsers();
  app.addContentTypeParser(
    '*',
    { parseAs: 'buffer', bodyLimit: config.MAX_REQUEST_BODY_BYTES },
    (_req, body, done) => done(null, body),
  );

  app.addHook('onSend', async (req, reply) => {
    reply.header('access-control-allow-origin', '*');
    if (req.method === 'OPTIONS') {
      reply.header('access-control-allow-methods', CAPTURE_METHODS.join(', '));
      const requested = req.headers['access-control-request-headers'];
      reply.header('access-control-allow-headers', requested ?? '*');
      reply.header('access-control-max-age', '600');
    }
  });

  const handler = async (
    req: FastifyRequest<{ Params: { binId: string } }>,
    reply: FastifyReply,
  ) => {
    if (req.raw.rawHeaders.length / 2 > config.MAX_HEADER_COUNT) throw errors.headersTooLarge();
    const bin = await bins.getForCapture(req.params.binId);
    const record = await capture.capture(bin, {
      method: req.method,
      url: req.raw.url ?? '',
      rawHeaders: req.raw.rawHeaders,
      body: Buffer.isBuffer(req.body) ? req.body : undefined,
      ip: req.ip,
    });
    return reply.code(200).send({ status: 'captured', requestId: record.id });
  };

  const routeBase = {
    method: [...CAPTURE_METHODS],
    bodyLimit: config.MAX_REQUEST_BODY_BYTES,
    handler,
  };
  app.route({ ...routeBase, url: '/b/:binId' });
  app.route({ ...routeBase, url: '/b/:binId/*' });
}
