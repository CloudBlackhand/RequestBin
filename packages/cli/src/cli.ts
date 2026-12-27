import { pathToFileURL } from 'node:url';
import { ApiError } from './client';
import { create } from './commands/create';
import { exportCommand } from './commands/export';
import { inspect } from './commands/inspect';
import { listen } from './commands/listen';
import { replay } from './commands/replay';
import { requests } from './commands/requests';
import { homeDir, paint, UsageError, type Io } from './context';
import { BinStore } from './store';

const VERSION = '0.1.0';

const HELP = `requestbin ${VERSION}: create bins, watch requests, inspect and replay them from the terminal.

Usage: requestbin <command> [options]

Commands:
  create                      Create a bin and remember it
  listen [bin]                Watch requests arrive; --forward <url> sends each one to a local app
  requests [bin]              List the latest captured requests
  inspect <id|latest>         Show one request in full
  replay <id|latest> --to URL Send a captured request again, from this machine
  export [bin]                Save requests as JSON or HAR (opens in browser devtools)

Common options:
  --api <url>      RequestBin server (default $REQUESTBIN_API_URL or http://localhost:3001)
  --bin <id>       Bin to use (default: the one created last)
  --token <token>  Management token (default $REQUESTBIN_TOKEN or the saved one)
  --json           Machine-readable output

create:  --name <text>  --ttl <30m|2h|1d>
listen:  --forward <url>  --exact  --include-sensitive  --timeout <10s>
inspect: --reveal  --body-only
export:  --format <json|har>  --request <id|latest>  --reveal  -o <file>
replay:  --to <url>  --exact  --method <M>  -H "Name: value"  --data <text>
         --include-sensitive  --timeout <10s>  --fail

Requests are replayed from your own machine, so http://localhost targets work.
Credential headers (authorization, cookie, api keys) are not sent unless you pass --include-sensitive.
`;

const COMMANDS = { create, listen, requests, inspect, replay, export: exportCommand } as const;

/** Runs the CLI and returns the exit code: 0 success, 1 failure, 2 usage error. */
export async function main(
  argv: string[],
  io: Io,
  store = new BinStore(homeDir(io.env)),
): Promise<number> {
  const [command, ...rest] = argv;
  if (!command || command === 'help' || command === '--help' || command === '-h') {
    io.stdout.write(HELP);
    return command ? 0 : 2;
  }
  if (command === '--version' || command === '-v') {
    io.stdout.write(`${VERSION}\n`);
    return 0;
  }
  const run = COMMANDS[command as keyof typeof COMMANDS];
  if (!run) {
    io.stderr.write(`Unknown command "${command}". Run \`requestbin help\`.\n`);
    return 2;
  }
  if (rest.includes('--help') || rest.includes('-h')) {
    io.stdout.write(HELP);
    return 0;
  }
  try {
    return await run(rest, io, store);
  } catch (err) {
    if (
      err instanceof UsageError ||
      (err instanceof TypeError && 'code' in err && String(err.code).startsWith('ERR_PARSE_ARGS'))
    ) {
      io.stderr.write(`${paint(io, 'red', 'Error:')} ${err.message}\n`);
      return 2;
    }
    if (err instanceof ApiError) {
      io.stderr.write(
        `${paint(io, 'red', 'Error:')} ${err.message}${err.code === 'UNAUTHORIZED' ? ' Check the bin id and token.' : ''}\n`,
      );
      return 1;
    }
    throw err;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const abort = new AbortController();
  process.once('SIGINT', () => abort.abort());
  process.once('SIGTERM', () => abort.abort());
  main(process.argv.slice(2), {
    stdout: process.stdout,
    stderr: process.stderr,
    env: process.env,
    signal: abort.signal,
    color: Boolean(process.stdout.isTTY) && !process.env.NO_COLOR,
  }).then(
    (code) => process.exit(code),
    (err: unknown) => {
      console.error(err instanceof Error ? err.message : err);
      process.exit(1);
    },
  );
}
