import os from 'node:os';
import path from 'node:path';

export const DEFAULT_API_URL = 'http://localhost:3001';

export interface Writer {
  write(chunk: string): unknown;
}

/** Everything a command needs from its environment, so tests can run it in-process. */
export interface Io {
  stdout: Writer;
  stderr: Writer;
  env: NodeJS.ProcessEnv;
  signal: AbortSignal;
  color: boolean;
}

export class UsageError extends Error {}

/** Parses `500ms`, `30s`, `15m`, `2h`, `1d` or a bare number of seconds into milliseconds. */
export function parseDuration(input: string, label = 'duration'): number {
  const match = /^(\d+(?:\.\d+)?)(ms|s|m|h|d)?$/.exec(input.trim());
  if (!match) throw new UsageError(`Invalid ${label} "${input}". Use 500ms, 30s, 15m, 2h or 1d.`);
  const unit = { ms: 1, s: 1000, m: 60_000, h: 3_600_000, d: 86_400_000 }[match[2] ?? 's']!;
  return Math.round(Number(match[1]) * unit);
}

export const homeDir = (env: NodeJS.ProcessEnv): string =>
  env.REQUESTBIN_HOME ?? path.join(os.homedir(), '.requestbin');

const ANSI = { dim: 2, red: 31, green: 32, yellow: 33, cyan: 36, bold: 1 } as const;

export function paint(io: Io, style: keyof typeof ANSI, text: string): string {
  return io.color ? `\u001b[${ANSI[style]}m${text}\u001b[0m` : text;
}
