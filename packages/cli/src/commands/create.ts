import { parseArgs } from 'node:util';
import { ApiClient } from '../client';
import { DEFAULT_API_URL, paint, parseDuration, type Io } from '../context';
import type { BinStore } from '../store';

export async function create(args: string[], io: Io, store: BinStore): Promise<number> {
  const { values } = parseArgs({
    args,
    options: {
      name: { type: 'string' },
      ttl: { type: 'string' },
      api: { type: 'string' },
      json: { type: 'boolean' },
    },
  });
  const apiUrl = (values.api ?? io.env.REQUESTBIN_API_URL ?? DEFAULT_API_URL).replace(/\/+$/, '');
  const ttlSeconds = values.ttl ? Math.round(parseDuration(values.ttl, 'ttl') / 1000) : undefined;
  const created = await new ApiClient(apiUrl).createBin({ name: values.name, ttlSeconds });

  if (!created.managementToken) {
    throw new Error('The server made a workspace bin, which has no management token to save.');
  }
  await store.save({
    id: created.id,
    apiUrl,
    captureUrl: created.captureUrl,
    token: created.managementToken,
    name: created.name,
    createdAt: created.createdAt,
    expiresAt: created.expiresAt,
  });

  if (values.json) {
    io.stdout.write(`${JSON.stringify(created, null, 2)}\n`);
    return 0;
  }
  const label = (text: string) => paint(io, 'dim', text.padEnd(12));
  io.stdout.write(
    [
      paint(io, 'green', 'Bin created'),
      `  ${label('Capture URL')}${created.captureUrl}`,
      `  ${label('Dashboard')}${created.dashboardUrl}`,
      `  ${label('Expires')}${created.expiresAt}`,
      '',
      `Send something:  curl -X POST '${created.captureUrl}' -d 'hello'`,
      'Watch it live:   requestbin listen',
      '',
    ].join('\n'),
  );
  return 0;
}
