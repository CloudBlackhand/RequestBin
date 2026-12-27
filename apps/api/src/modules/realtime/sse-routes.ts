import type { FastifyInstance } from 'fastify';
import type { BinService, Clock } from '../bins/bin-service';
import type { BinEvent, EventBus } from './events';
import { createSseWriter } from './sse-writer';

export interface SseRoutesOptions {
  bins: BinService;
  bus: EventBus;
  clock: Clock;
  heartbeatMs?: number;
  /** A client whose unread backlog passes this many bytes is disconnected. */
  maxBufferedBytes?: number;
  corsHeaders: (origin: string | undefined) => Record<string, string>;
}

export async function sseRoutes(app: FastifyInstance, opts: SseRoutesOptions) {
  const {
    bins,
    bus,
    clock,
    heartbeatMs = 20_000,
    maxBufferedBytes = 1_048_576,
    corsHeaders,
  } = opts;

  app.addHook('onClose', async () => bus.closeAll());

  app.get<{ Params: { binId: string } }>('/api/v1/bins/:binId/events', async (req, reply) => {
    const { bin } = await bins.authorize(req.params.binId, req.headers.authorization, 'read');
    reply.hijack();
    const res = reply.raw;
    res.writeHead(200, {
      ...corsHeaders(req.headers.origin),
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-store, no-transform',
      connection: 'keep-alive',
      'x-accel-buffering': 'no',
      'x-content-type-options': 'nosniff',
    });

    let closed = false;
    const cleanup = () => {
      closed = true;
      sse.close();
      clearInterval(timer);
      unsubscribe();
      unregister();
    };
    const sse = createSseWriter(res, maxBufferedBytes, () => {
      if (closed) return;
      cleanup();
      req.log.warn('closed an event stream whose client stopped reading');
    });
    const end = () => {
      if (closed) return;
      cleanup();
      res.end();
    };

    const onEvent = (event: BinEvent) => {
      sse.event(event.type, event.type === 'request' ? event.request : {});
      if (event.type === 'deleted' || event.type === 'expired') end();
    };
    const unsubscribe = bus.subscribe(bin.id, onEvent);
    const unregister = bus.registerCloser(end);
    const timer = setInterval(() => {
      if (clock() >= bin.expiresAt) return onEvent({ type: 'expired' });
      sse.comment('ping');
    }, heartbeatMs);
    timer.unref();

    sse.retry(3000);
    sse.event('ready', { binId: bin.id, heartbeatSeconds: heartbeatMs / 1000 });
    req.raw.on('close', end);
  });
}
