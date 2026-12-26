import { setTimeout as delay } from 'node:timers/promises';
import type { BinResponse } from '@requestbin/shared';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { Config } from '../../config';
import { errors } from '../../lib/errors';
import type { BinService } from '../bins/bin-service';
import type { BinRecord } from '../storage/types';
import type { CaptureService } from './capture-service';

const CAPTURE_METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS', 'HEAD'] as const;

declare module 'fastify' {
  interface FastifyRequest {
    /** The bin a capture request was addressed to, resolved before its body is read. */
    captureBin?: BinRecord;
  }
}

const carriesBody = (req: FastifyRequest) =>
  (req.headers['content-length'] !== undefined && req.headers['content-length'] !== '0') ||
  req.headers['transfer-encoding'] !== undefined;

export interface CaptureRoutesOptions {
  config: Config;
  bins: BinService;
  capture: CaptureService;
}

async function sendCustomResponse(req: FastifyRequest, reply: FastifyReply, response: BinResponse) {
  if (response.delayMs > 0) {
    const aborted = new AbortController();
    req.raw.once('close', () => aborted.abort());
    await delay(response.delayMs, undefined, { signal: aborted.signal }).catch(() => undefined);
  }
  reply.code(response.status).headers(response.headers);
  if (!reply.hasHeader('content-type')) reply.type('text/plain; charset=utf-8');
  return reply.header('content-security-policy', 'sandbox').send(Buffer.from(response.body));
}

export async function captureRoutes(app: FastifyInstance, opts: CaptureRoutesOptions) {
  const { config, bins, capture } = opts;

  app.removeAllContentTypeParsers();
  app.addContentTypeParser(
    '*',
    { parseAs: 'buffer', bodyLimit: config.MAX_REQUEST_BODY_BYTES },
    (_req, body, done) => done(null, body),
  );

  app.decorateRequest('captureBin', undefined);

  // Resolve the bin before the body is read, so uploads to unknown or expired bins cost nothing.
  app.addHook(
    'onRequest',
    async (req: FastifyRequest<{ Params: { binId: string } }>, reply: FastifyReply) => {
      try {
        if (req.raw.rawHeaders.length / 2 > config.MAX_HEADER_COUNT) throw errors.headersTooLarge();
        req.captureBin = await bins.getForCapture(req.params.binId);
      } catch (err) {
        // Nothing this sender uploads will be stored, so tell it to stop sending.
        if (carriesBody(req)) reply.header('connection', 'close');
        throw err;
      }
    },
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
    const bin = req.captureBin!;
    const record = await capture.capture(bin, {
      method: req.method,
      url: req.raw.url ?? '',
      rawHeaders: req.raw.rawHeaders,
      body: Buffer.isBuffer(req.body) ? req.body : undefined,
      ip: req.ip,
    });
    if (!bin.response) return reply.code(200).send({ status: 'captured', requestId: record.id });
    return sendCustomResponse(req, reply, bin.response);
  };

  const routeBase = {
    method: [...CAPTURE_METHODS],
    bodyLimit: config.MAX_REQUEST_BODY_BYTES,
    handler,
  };
  app.route({ ...routeBase, url: '/b/:binId' });
  app.route({ ...routeBase, url: '/b/:binId/*' });
}
