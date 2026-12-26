import { parseArgs } from 'node:util';
import { UsageError, type Io } from '../context';
import { requestLine } from '../format';
import { COMMON_OPTIONS, resolveBin } from '../resolve';
import type { BinStore } from '../store';

export async function requests(args: string[], io: Io, store: BinStore): Promise<number> {
  const { values, positionals } = parseArgs({
    args,
    allowPositionals: true,
    options: { ...COMMON_OPTIONS, limit: { type: 'string' }, json: { type: 'boolean' } },
  });
  const limit = values.limit ? Number(values.limit) : 20;
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
    throw new UsageError('--limit must be a whole number from 1 to 100.');
  }
  const r = await resolveBin(values, positionals[0], io, store);
  const page = await r.client.listRequests(r.binId, r.token, limit);

  if (values.json) {
    io.stdout.write(`${JSON.stringify(page.items, null, 2)}\n`);
    return 0;
  }
  if (page.items.length === 0) {
    io.stdout.write('No requests captured yet.\n');
    return 0;
  }
  for (const item of page.items) io.stdout.write(`${item.id}  ${requestLine(io, r.binId, item)}\n`);
  return 0;
}
