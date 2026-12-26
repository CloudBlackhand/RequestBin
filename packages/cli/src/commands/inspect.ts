import { parseArgs } from 'node:util';
import { UsageError, type Io } from '../context';
import { inspectText } from '../format';
import { COMMON_OPTIONS, resolveBin, resolveRequestId } from '../resolve';
import type { BinStore } from '../store';

export async function inspect(args: string[], io: Io, store: BinStore): Promise<number> {
  const { values, positionals } = parseArgs({
    args,
    allowPositionals: true,
    options: {
      ...COMMON_OPTIONS,
      reveal: { type: 'boolean' },
      json: { type: 'boolean' },
      'body-only': { type: 'boolean' },
    },
  });
  const requestId = positionals[0];
  if (!requestId)
    throw new UsageError(
      'Usage: requestbin inspect <request-id|latest> [--bin id] [--reveal] [--json]',
    );

  const r = await resolveBin(values, undefined, io, store);
  const id = await resolveRequestId(requestId, r);
  const detail = await r.client.getRequest(r.binId, id, r.token, !values.reveal);

  if (values.json) io.stdout.write(`${JSON.stringify(detail, null, 2)}\n`);
  else if (values['body-only']) io.stdout.write(detail.body.raw);
  else io.stdout.write(`${inspectText(io, detail)}\n`);
  return 0;
}
