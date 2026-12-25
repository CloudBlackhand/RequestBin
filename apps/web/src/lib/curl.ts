const shellQuote = (value: string): string => `'${value.replaceAll("'", `'\\''`)}'`;

export function sampleCurl(captureUrl: string): string {
  return [
    `curl -X POST ${shellQuote(`${captureUrl}?source=local`)} \\`,
    `  -H 'Content-Type: application/json' \\`,
    `  -d '{"event":"payment.succeeded","id":"evt_123","amount":4990}'`,
  ].join('\n');
}
