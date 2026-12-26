import type { FastifyInstance } from 'fastify';
import type { BinService, Clock } from '../bins/bin-service';
import type { BinEvent, EventBus } from './events';

export interface SseRoutesOptions {
  bins: BinService;
  bus: EventBus;
  clock: Clock;
  heartbeatMs?: number;
  corsHeaders: (origin: string | undefined) => Record<string, string>;
}

export async function sseRoutes(app: FastifyInstance, opts: SseRoutesOptions) {
  const { bins, bus, clock, heartbeatMs = 20_000, corsHeaders } = opts;

  app.addHook('onClose', async () => bus.closeAll());

  app.get<{ Params: { binId: string } }>('/api/v1/bins/:binId/events', async (req, reply) => {
    const bin = await bins.authorize(req.params.binId, req.headers.authorization);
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
    const send = (event: string, data: unknown) => {
      if (!closed) res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    };
    const end = () => {
      if (closed) return;
      closed = true;
      clearInterval(timer);
      unsubscribe();
      unregister();
      res.end();
    };

    const onEvent = (event: BinEvent) => {
      send(event.type, event.type === 'request' ? event.request : {});
      if (event.type === 'deleted' || event.type === 'expired') end();
    };
    const unsubscribe = bus.subscribe(bin.id, onEvent);
    const unregister = bus.registerCloser(end);
    const timer = setInterval(() => {
      if (clock() >= bin.expiresAt) return onEvent({ type: 'expired' });
      if (!closed) res.write(': ping\n\n');
    }, heartbeatMs);
    timer.unref();

    res.write('retry: 3000\n\n');
    send('ready', { binId: bin.id, heartbeatSeconds: heartbeatMs / 1000 });
    req.raw.on('close', end);
  });
}
