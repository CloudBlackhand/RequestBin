import type { CapturedRequestDetail, ReplayPlan } from '@requestbin/shared';

const shellQuote = (value: string): string => `'${value.replaceAll("'", `'\\''`)}'`;

export function sampleCurl(captureUrl: string): string {
  return [
    `curl -X POST ${shellQuote(`${captureUrl}?source=local`)} \\`,
    `  -H 'Content-Type: application/json' \\`,
    `  -d '{"event":"payment.succeeded","id":"evt_123","amount":4990}'`,
  ].join('\n');
}

const CURL_MANAGED_HEADERS = new Set(['host', 'content-length', 'connection', 'transfer-encoding']);

/** Rebuilds a captured request as a cURL command that can be pasted into a terminal. */
export function requestToCurl(detail: CapturedRequestDetail, captureUrl: string): string {
  const query = new URLSearchParams();
  for (const [key, values] of Object.entries(detail.query)) {
    for (const value of values) query.append(key, value);
  }
  const search = query.size ? `?${query}` : '';
  const url = `${new URL(captureUrl).origin}${detail.path}${search}`;

  const method =
    detail.method === 'GET' ? '' : detail.method === 'HEAD' ? '-I ' : `-X ${detail.method} `;
  const parts = [`curl ${method}${shellQuote(url)}`];
  for (const [name, values] of Object.entries(detail.headers)) {
    if (CURL_MANAGED_HEADERS.has(name.toLowerCase())) continue;
    for (const value of values) parts.push(`-H ${shellQuote(`${name}: ${value}`)}`);
  }

  const { body } = detail;
  const binary = body.encoding === 'base64';
  if (body.sizeBytes > 0)
    parts.push(binary ? '--data-binary @-' : `--data-raw ${shellQuote(body.raw)}`);

  const command = parts.join(' \\\n  ');
  return binary && body.sizeBytes > 0
    ? `printf '%s' ${shellQuote(body.raw)} | base64 -d | ${command}`
    : command;
}

/** Turns an edited replay into a cURL command that sends exactly that request from a terminal. */
export function planToCurl(plan: ReplayPlan): string {
  const method = plan.method === 'GET' ? '' : plan.method === 'HEAD' ? '-I ' : `-X ${plan.method} `;
  const parts = [`curl ${method}${shellQuote(plan.url)}`];
  for (const [name, value] of plan.headers) parts.push(`-H ${shellQuote(`${name}: ${value}`)}`);

  const hasBody = !!plan.body?.length;
  let text: string | null = null;
  if (hasBody) {
    try {
      text = new TextDecoder('utf-8', { fatal: true }).decode(plan.body);
    } catch {
      text = null;
    }
    if (text?.includes('\u0000')) text = null;
    parts.push(text === null ? '--data-binary @-' : `--data-raw ${shellQuote(text)}`);
  }
  const command = parts.join(' \\\n  ');
  if (!hasBody || text !== null) return command;
  let binary = '';
  for (const byte of plan.body!) binary += String.fromCharCode(byte);
  return `printf '%s' ${shellQuote(btoa(binary))} | base64 -d | ${command}`;
}
