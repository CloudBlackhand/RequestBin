import { parseArgs } from 'node:util';
import { paint, parseDuration, UsageError, type Io } from '../context';
import { describePlan, outcomeLine } from '../format';
import { planReplay, ReplayError, sendReplay, type ReplayOptions } from '../replay';
import { COMMON_OPTIONS, resolveBin, resolveRequestId } from '../resolve';
import type { BinStore } from '../store';

const PREVIEW_CHARS = 800;

export function parseHeaderFlags(flags: string[] = []): Record<string, string> {
  const headers: Record<string, string> = {};
  for (const flag of flags) {
    const index = flag.indexOf(':');
    if (index < 1) throw new UsageError(`Invalid header "${flag}". Use -H 'Name: value'.`);
    headers[flag.slice(0, index).trim()] = flag.slice(index + 1).trim();
  }
  return headers;
}

export async function replay(args: string[], io: Io, store: BinStore): Promise<number> {
  const { values, positionals } = parseArgs({
    args,
    allowPositionals: true,
    options: {
      ...COMMON_OPTIONS,
      to: { type: 'string' },
      exact: { type: 'boolean' },
      method: { type: 'string' },
      header: { type: 'string', short: 'H', multiple: true },
      data: { type: 'string' },
      'include-sensitive': { type: 'boolean' },
      timeout: { type: 'string' },
      fail: { type: 'boolean' },
      json: { type: 'boolean' },
    },
  });
  const requestId = positionals[0];
  if (!requestId || !values.to) {
    throw new UsageError(
      'Usage: requestbin replay <request-id|latest> --to <url> [--exact] [--method M] [-H "A: b"] [--data S]',
    );
  }
  const timeoutMs = values.timeout ? parseDuration(values.timeout, 'timeout') : 10_000;

  const r = await resolveBin(values, undefined, io, store);
  const id = await resolveRequestId(requestId, r);
  const detail = await r.client.getRequest(r.binId, id, r.token, !values['include-sensitive']);

  const options: ReplayOptions = {
    target: values.to,
    exact: values.exact,
    method: values.method,
    headers: parseHeaderFlags(values.header),
    data: values.data,
    includeSensitive: values['include-sensitive'],
  };
  let plan;
  try {
    plan = planReplay(detail, r.captureUrl, options);
  } catch (err) {
    if (err instanceof ReplayError) throw new UsageError(err.message);
    throw err;
  }

  if (plan.skippedSensitive.length) {
    io.stderr.write(
      `${paint(io, 'yellow', 'Not sent:')} ${plan.skippedSensitive.join(', ')} (credentials; add --include-sensitive to send them)\n`,
    );
  }
  if (!values.json) io.stdout.write(`${paint(io, 'dim', '→')} ${describePlan(plan)}\n`);
  const outcome = await sendReplay(plan, { timeoutMs, signal: io.signal });

  if (values.json) {
    io.stdout.write(
      `${JSON.stringify({ requestId: id, request: { method: plan.method, url: plan.url }, outcome }, null, 2)}\n`,
    );
  } else {
    io.stdout.write(`${paint(io, 'dim', '←')} ${outcomeLine(io, outcome)}\n`);
    if (outcome.ok && outcome.response.body) {
      const { body } = outcome.response;
      const preview = body.length > PREVIEW_CHARS ? `${body.slice(0, PREVIEW_CHARS)}…` : body;
      io.stdout.write(`\n${preview}\n`);
    }
  }
  if (!outcome.ok) return 1;
  return values.fail && outcome.response.status >= 400 ? 1 : 0;
}
