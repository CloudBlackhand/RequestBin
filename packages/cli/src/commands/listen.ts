import { parseArgs } from 'node:util';
import type { RequestSummary } from '@requestbin/shared';
import { ApiError } from '../client';
import { paint, parseDuration, UsageError, type Io } from '../context';
import { describePlan, outcomeLine, requestLine } from '../format';
import {
  checkTarget,
  isAlreadyReplayed,
  planReplay,
  ReplayError,
  sendReplay,
  type ReplayOutcome,
} from '../replay';
import { COMMON_OPTIONS, resolveBin } from '../resolve';
import type { BinStore } from '../store';

const MAX_RETRY_DELAY_MS = 15_000;
const SEEN_LIMIT = 2000;

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) return resolve();
    const timer = setTimeout(done, ms);
    signal.addEventListener('abort', done, { once: true });
    function done() {
      clearTimeout(timer);
      signal.removeEventListener('abort', done);
      resolve();
    }
  });
}

export async function listen(args: string[], io: Io, store: BinStore): Promise<number> {
  const { values, positionals } = parseArgs({
    args,
    allowPositionals: true,
    options: {
      ...COMMON_OPTIONS,
      forward: { type: 'string' },
      exact: { type: 'boolean' },
      'include-sensitive': { type: 'boolean' },
      timeout: { type: 'string' },
      json: { type: 'boolean' },
    },
  });
  const r = await resolveBin(values, positionals[0], io, store);
  const timeoutMs = values.timeout ? parseDuration(values.timeout, 'timeout') : 10_000;
  const target = values.forward;
  if (target) {
    try {
      checkTarget(target, r.captureUrl);
    } catch (err) {
      if (err instanceof ReplayError) throw new UsageError(err.message);
      throw err;
    }
  } else if (values.exact || values['include-sensitive']) {
    throw new UsageError('--exact and --include-sensitive only apply together with --forward.');
  }

  const seen = new Set<string>();
  const remember = (id: string) => {
    seen.add(id);
    if (seen.size > SEEN_LIMIT) seen.delete(seen.values().next().value!);
  };
  // Whatever is already in the bin is history; only new arrivals are shown and forwarded.
  for (const item of (await r.client.listRequests(r.binId, r.token, 100)).items) remember(item.id);

  if (!values.json) {
    io.stderr.write(
      `${paint(io, 'green', 'Listening')} on ${r.captureUrl}  ${paint(io, 'dim', '(Ctrl+C to stop)')}\n`,
    );
    if (target) io.stderr.write(`${paint(io, 'green', 'Forwarding')} to ${target}\n`);
  }

  let warnedSensitive = false;
  async function handle(summary: RequestSummary) {
    let outcome: ReplayOutcome | undefined;
    let forwarded: { method: string; url: string } | undefined;
    let note: string | undefined;
    if (target) {
      try {
        const detail = await r.client.getRequest(
          r.binId,
          summary.id,
          r.token,
          !values['include-sensitive'],
        );
        if (isAlreadyReplayed(detail)) note = 'not forwarded: it is already a replay';
        else {
          const plan = planReplay(detail, r.captureUrl, {
            target,
            exact: values.exact,
            includeSensitive: values['include-sensitive'],
          });
          if (plan.skippedSensitive.length && !warnedSensitive) {
            warnedSensitive = true;
            io.stderr.write(
              `${paint(io, 'yellow', 'Not forwarding')} ${plan.skippedSensitive.join(', ')} (credentials; use --include-sensitive to send them)\n`,
            );
          }
          forwarded = { method: plan.method, url: plan.url };
          outcome = await sendReplay(plan, { timeoutMs, signal: io.signal });
          if (!values.json) note = `${describePlan(plan)}  ${outcomeLine(io, outcome)}`;
        }
      } catch (err) {
        note = `forward failed: ${err instanceof Error ? err.message : 'unknown error'}`;
      }
    }
    if (values.json) {
      io.stdout.write(
        `${JSON.stringify({ type: 'request', request: summary, forwarded, outcome, note })}\n`,
      );
      return;
    }
    io.stdout.write(`${requestLine(io, r.binId, summary)}\n`);
    if (note) io.stdout.write(`${paint(io, 'dim', '          →')} ${note}\n`);
  }

  // Requests are handled one at a time so output and deliveries keep their arrival order.
  let queue: Promise<void> = Promise.resolve();
  const enqueue = (summary: RequestSummary) => {
    if (seen.has(summary.id)) return;
    remember(summary.id);
    queue = queue.then(() => handle(summary)).catch(() => undefined);
  };
  const catchUp = async () => {
    try {
      const page = await r.client.listRequests(r.binId, r.token, 100);
      for (const item of [...page.items].reverse()) enqueue(item);
    } catch {
      /* the stream stays open; the next reconnect tries again */
    }
  };

  let exitCode: number | null = null;
  let delay = 1000;
  while (!io.signal.aborted && exitCode === null) {
    const connection = new AbortController();
    const signal = AbortSignal.any([io.signal, connection.signal]);
    let ready = false;
    try {
      await r.client.stream(
        r.binId,
        r.token,
        (event) => {
          if (event.type === 'ready') {
            ready = true;
            void catchUp();
          } else if (event.type === 'request') enqueue(event.request);
          else if (event.type === 'cleared' && !values.json)
            io.stderr.write(`${paint(io, 'dim', 'History cleared.')}\n`);
          else if (event.type === 'deleted' || event.type === 'expired') {
            io.stderr.write(`${paint(io, 'yellow', `Bin ${event.type}.`)} Stopping.\n`);
            exitCode = 0;
            connection.abort();
          }
        },
        signal,
      );
    } catch (err) {
      if (io.signal.aborted || exitCode !== null) break;
      if (err instanceof ApiError && err.terminal) {
        io.stderr.write(`${paint(io, 'red', 'Error:')} ${err.message}\n`);
        exitCode = 1;
        break;
      }
    }
    if (io.signal.aborted || exitCode !== null) break;
    if (ready) delay = 1000;
    if (!values.json)
      io.stderr.write(
        `${paint(io, 'yellow', 'Connection lost.')} Retrying in ${Math.round(delay / 1000)}s…\n`,
      );
    await sleep(delay, io.signal);
    delay = Math.min(delay * 2, MAX_RETRY_DELAY_MS);
  }
  await queue;
  return exitCode ?? 0;
}
