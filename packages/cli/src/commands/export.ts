import { writeFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { toExportJson, toHar, type CapturedRequestDetail } from '@requestbin/shared';
import { UsageError, type Io } from '../context';
import { COMMON_OPTIONS, resolveBin, resolveRequestId } from '../resolve';
import type { BinStore } from '../store';

const PAGE = 100;
const PARALLEL = 5;

export async function exportCommand(args: string[], io: Io, store: BinStore): Promise<number> {
  const { values, positionals } = parseArgs({
    args,
    allowPositionals: true,
    options: {
      ...COMMON_OPTIONS,
      format: { type: 'string', default: 'json' },
      request: { type: 'string' },
      reveal: { type: 'boolean' },
      output: { type: 'string', short: 'o' },
    },
  });
  if (values.format !== 'json' && values.format !== 'har') {
    throw new UsageError('--format must be "json" or "har".');
  }
  const r = await resolveBin(values, positionals[0], io, store);
  const redact = !values.reveal;

  const ids: string[] = [];
  if (values.request) ids.push(await resolveRequestId(values.request, r));
  else {
    let cursor: string | undefined;
    do {
      const page = await r.client.listRequests(r.binId, r.token, PAGE, cursor);
      ids.push(...page.items.map((i) => i.id));
      cursor = page.nextCursor ?? undefined;
    } while (cursor);
    ids.reverse();
  }

  const details: CapturedRequestDetail[] = new Array(ids.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(PARALLEL, ids.length) }, async () => {
      while (next < ids.length) {
        const i = next++;
        details[i] = await r.client.getRequest(r.binId, ids[i]!, r.token, redact);
      }
    }),
  );

  const document =
    values.format === 'har'
      ? toHar(details, r.captureUrl)
      : toExportJson(details, { binId: r.binId, redacted: redact });
  const text = `${JSON.stringify(document, null, 2)}\n`;

  if (!values.output) {
    io.stdout.write(text);
    return 0;
  }
  await writeFile(values.output, text, { mode: redact ? 0o644 : 0o600 });
  io.stderr.write(
    `Exported ${details.length} request${details.length === 1 ? '' : 's'} to ${values.output}${redact ? '' : ' (sensitive values included)'}.\n`,
  );
  return 0;
}
