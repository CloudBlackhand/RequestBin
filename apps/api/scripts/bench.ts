/**
 * Load benchmark for the RequestBin API. Spawns the server as a child process, then measures:
 *
 *   - capture throughput: autocannon against POST /b/:binId with 1 KiB and 64 KiB JSON bodies
 *   - SSE fan-out: N subscribers on /api/v1/bins/:binId/events while events are captured at a
 *     steady pace; per-delivery latency (arrival minus the server's receivedAt) and event loss
 *
 * Writes bench/out/results-<store>.json and results-<store>.md at the repository root.
 * Usage: pnpm bench [--smoke]   (DATABASE_URL in the environment selects the PostgreSQL store)
 */
import { execSync, spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { setTimeout as sleep } from 'node:timers/promises';
import autocannon from 'autocannon';
import { SseParser } from '@requestbin/shared';
import {
  parseBenchArgs,
  percentileStats,
  renderConsoleSummary,
  renderMarkdown,
  type BenchResults,
  type CapturePhaseResult,
  type FanoutPhaseResult,
} from './bench-report';

const here = path.dirname(fileURLToPath(import.meta.url));
const apiDir = path.resolve(here, '..');
const repoRoot = path.resolve(apiDir, '..', '..');
const outDir = path.join(repoRoot, 'bench', 'out');

interface Profile {
  capture: { bodyBytes: number; connections: number; duration: number }[];
  fanoutSubscribers: number[];
  fanoutEvents: number;
  fanoutPace: number;
  warmupDuration: number;
  graceMs: number;
}

const FULL: Profile = {
  capture: [
    { bodyBytes: 1024, connections: 50, duration: 10 },
    { bodyBytes: 65536, connections: 50, duration: 10 },
  ],
  fanoutSubscribers: [100, 500],
  fanoutEvents: 200,
  fanoutPace: 20,
  warmupDuration: 3,
  graceMs: 3000,
};

const SMOKE: Profile = {
  capture: [
    { bodyBytes: 1024, connections: 5, duration: 2 },
    { bodyBytes: 65536, connections: 5, duration: 2 },
  ],
  fanoutSubscribers: [10],
  fanoutEvents: 20,
  fanoutPace: 10,
  warmupDuration: 1,
  graceMs: 1000,
};

/** The bin caps are raised so eviction does not dominate the measurement, yet memory stays bounded. */
const CHILD_ENV: Record<string, string> = {
  HOST: '127.0.0.1',
  RATE_LIMIT_ENABLED: 'false',
  MAX_REQUESTS_PER_BIN: '100000',
  MAX_BIN_BYTES: '1073741824',
  AUTO_MIGRATE: 'true',
};

function jsonBodyOfSize(bytes: number): string {
  const wrapper = '{"d":""}'.length;
  return `{"d":"${'x'.repeat(Math.max(0, bytes - wrapper))}"}`;
}

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.once('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const port = (srv.address() as net.AddressInfo).port;
      srv.close(() => resolve(port));
    });
  });
}

function tailFile(file: string, lines = 30): string {
  try {
    return fs.readFileSync(file, 'utf8').trim().split('\n').slice(-lines).join('\n');
  } catch {
    return '(no server log)';
  }
}

function gitCommit(): string | null {
  try {
    return execSync('git rev-parse HEAD', { cwd: repoRoot, stdio: ['ignore', 'pipe', 'ignore'] })
      .toString()
      .trim();
  } catch {
    return null;
  }
}

interface ServerHandle {
  child: ChildProcess;
  base: string;
  logFile: string;
  exited: boolean;
}

let serverLogFile: string | undefined;

async function startServer(
  store: 'memory' | 'postgres',
  databaseUrl?: string,
): Promise<ServerHandle> {
  fs.mkdirSync(outDir, { recursive: true });
  const logFile = path.join(outDir, `server-${store}.log`);
  serverLogFile = logFile;
  const logFd = fs.openSync(logFile, 'w');
  const require = createRequire(import.meta.url);
  const tsxCli = path.join(path.dirname(require.resolve('tsx/package.json')), 'dist', 'cli.mjs');
  const port = await freePort();
  const env: Record<string, string> = {
    ...process.env,
    ...CHILD_ENV,
    PORT: String(port),
  } as Record<string, string>;
  delete env.DATABASE_URL;
  if (databaseUrl) env.DATABASE_URL = databaseUrl;
  const child = spawn(process.execPath, [tsxCli, 'src/server.ts'], {
    cwd: apiDir,
    env,
    stdio: ['ignore', logFd, logFd],
  });
  fs.closeSync(logFd);
  const handle: ServerHandle = {
    child,
    base: `http://127.0.0.1:${port}`,
    logFile,
    exited: false,
  };
  child.once('exit', () => {
    handle.exited = true;
  });
  return handle;
}

async function waitForHealth(server: ServerHandle, timeoutMs = 20_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (server.exited) throw new Error('the server process exited before becoming healthy');
    try {
      const res = await fetch(`${server.base}/health`);
      if (res.ok) return;
    } catch {
      /* not up yet */
    }
    await sleep(100);
  }
  throw new Error('the server did not become healthy in time');
}

async function createBin(base: string): Promise<{ id: string; token: string }> {
  const res = await fetch(`${base}/api/v1/bins`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: '{}',
  });
  if (!res.ok) throw new Error(`bin creation failed with ${res.status}`);
  const json = (await res.json()) as { id: string; managementToken: string };
  return { id: json.id, token: json.managementToken };
}

async function capturePhase(
  base: string,
  binId: string,
  phase: Profile['capture'][number],
): Promise<CapturePhaseResult> {
  const result = await autocannon({
    url: `${base}/b/${binId}`,
    method: 'POST',
    connections: phase.connections,
    duration: phase.duration,
    body: jsonBodyOfSize(phase.bodyBytes),
    headers: { 'content-type': 'application/json' },
  });
  return {
    bodyBytes: phase.bodyBytes,
    connections: phase.connections,
    durationSeconds: phase.duration,
    requestsTotal: result.requests.total,
    requestsPerSecond: result.requests.average,
    errors: result.errors,
    timeouts: result.timeouts,
    non2xx: result.non2xx,
    latencyMs: {
      count: result.latency.totalCount,
      avg: result.latency.mean,
      min: result.latency.min,
      max: result.latency.max,
      p50: result.latency.p50,
      p97_5: result.latency.p97_5,
      p99: result.latency.p99,
    },
  };
}

interface SubscriberState {
  ready: boolean;
  endedEarly: boolean;
  received: Set<string>;
}

async function readEvents(
  body: ReadableStream<Uint8Array>,
  sub: SubscriberState,
  latencies: number[],
  signal: AbortSignal,
): Promise<void> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  const parser = new SseParser();
  const onAbort = () => void reader.cancel().catch(() => undefined);
  signal.addEventListener('abort', onAbort, { once: true });
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) {
        if (!signal.aborted) sub.endedEarly = true;
        return;
      }
      for (const message of parser.push(decoder.decode(value, { stream: true }))) {
        if (message.event === 'ready') {
          sub.ready = true;
        } else if (message.event === 'request') {
          try {
            const data = JSON.parse(message.data) as { id: string; receivedAt: string };
            sub.received.add(data.id);
            latencies.push(Date.now() - new Date(data.receivedAt).getTime());
          } catch {
            /* a malformed event is ignored, matching the dashboard client */
          }
        }
      }
    }
  } catch {
    if (!signal.aborted) sub.endedEarly = true;
  } finally {
    signal.removeEventListener('abort', onAbort);
  }
}

async function fanoutPhase(
  base: string,
  binId: string,
  token: string,
  subscribers: number,
  events: number,
  pace: number,
  graceMs: number,
): Promise<FanoutPhaseResult> {
  const eventsUrl = `${base}/api/v1/bins/${binId}/events`;
  const captureUrl = `${base}/b/${binId}`;
  const body = jsonBodyOfSize(256);
  const latencies: number[] = [];
  const subs: SubscriberState[] = Array.from({ length: subscribers }, () => ({
    ready: false,
    endedEarly: false,
    received: new Set<string>(),
  }));
  const stop = new AbortController();
  const readers: Promise<void>[] = [];

  await Promise.all(
    subs.map(async (sub) => {
      const res = await fetch(eventsUrl, {
        headers: { authorization: `Bearer ${token}` },
        signal: stop.signal,
      });
      if (!res.ok || !res.body) throw new Error(`a subscriber was refused with ${res.status}`);
      readers.push(readEvents(res.body, sub, latencies, stop.signal));
    }),
  );

  const readyDeadline = Date.now() + 10_000;
  while (!subs.every((s) => s.ready)) {
    if (Date.now() > readyDeadline) throw new Error('not all subscribers became ready in time');
    await sleep(25);
  }

  const sentIds = new Set<string>();
  let sendErrors = 0;
  const pending: Promise<void>[] = [];
  const intervalMs = 1000 / pace;
  const started = Date.now();
  for (let i = 0; i < events; i++) {
    pending.push(
      (async () => {
        try {
          const res = await fetch(captureUrl, {
            method: 'POST',
            body,
            headers: { 'content-type': 'application/json' },
          });
          if (!res.ok) {
            sendErrors++;
            return;
          }
          const json = (await res.json()) as { requestId?: string };
          if (json.requestId) sentIds.add(json.requestId);
        } catch {
          sendErrors++;
        }
      })(),
    );
    const wait = started + (i + 1) * intervalMs - Date.now();
    if (wait > 0) await sleep(wait);
  }
  await Promise.all(pending);
  await sleep(graceMs);

  stop.abort();
  await Promise.allSettled(readers);

  const expected = sentIds.size * subscribers;
  let received = 0;
  let subscribersWithLoss = 0;
  let worstSubscriberLoss = 0;
  for (const sub of subs) {
    received += sub.received.size;
    let loss = 0;
    for (const id of sentIds) if (!sub.received.has(id)) loss++;
    if (loss > 0) subscribersWithLoss++;
    worstSubscriberLoss = Math.max(worstSubscriberLoss, loss);
  }

  return {
    subscribers,
    eventsSent: sentIds.size,
    sendErrors,
    pacePerSecond: pace,
    deliveriesExpected: expected,
    deliveriesReceived: received,
    lossFraction: expected === 0 ? 0 : 1 - received / expected,
    subscribersWithLoss,
    worstSubscriberLoss,
    disconnectedSubscribers: subs.filter((s) => s.endedEarly).length,
    latencyMs: percentileStats(latencies),
  };
}

async function main(): Promise<number> {
  const args = parseBenchArgs(process.argv.slice(2));
  if (args.help) {
    console.log(
      'usage: pnpm bench [--smoke]\n  DATABASE_URL in the environment selects PostgreSQL.',
    );
    return 0;
  }
  const profile = args.smoke ? SMOKE : FULL;
  const databaseUrl = process.env.DATABASE_URL;
  const store: BenchResults['store'] = databaseUrl ? 'postgres' : 'memory';
  const startedAt = new Date();

  console.log(
    `benchmark: ${args.smoke ? 'smoke' : 'full'} run, ${store} store` +
      `${databaseUrl ? '' : ' (set DATABASE_URL for PostgreSQL)'}`,
  );
  const server = await startServer(store, databaseUrl);
  const stopServer = () => {
    if (!server.exited) server.child.kill('SIGTERM');
  };
  process.once('SIGINT', () => {
    stopServer();
    process.exit(1);
  });

  let results: BenchResults | undefined;
  try {
    await waitForHealth(server);
    console.log('server is up, warming up');

    const warmupBin = await createBin(server.base);
    await autocannon({
      url: `${server.base}/b/${warmupBin.id}`,
      method: 'POST',
      connections: 10,
      duration: profile.warmupDuration,
      body: jsonBodyOfSize(1024),
      headers: { 'content-type': 'application/json' },
    });

    const capture: CapturePhaseResult[] = [];
    for (const phase of profile.capture) {
      const bin = await createBin(server.base);
      console.log(`capture phase: ${phase.bodyBytes} byte body, ${phase.connections} connections`);
      capture.push(await capturePhase(server.base, bin.id, phase));
    }

    const fanout: FanoutPhaseResult[] = [];
    for (const subscribers of profile.fanoutSubscribers) {
      const bin = await createBin(server.base);
      console.log(
        `fan-out phase: ${subscribers} subscribers, ${profile.fanoutEvents} events at ${profile.fanoutPace}/s`,
      );
      fanout.push(
        await fanoutPhase(
          server.base,
          bin.id,
          bin.token,
          subscribers,
          profile.fanoutEvents,
          profile.fanoutPace,
          profile.graceMs,
        ),
      );
    }

    results = {
      version: 1,
      store,
      smoke: args.smoke,
      startedAt: startedAt.toISOString(),
      finishedAt: new Date().toISOString(),
      environment: {
        node: process.version,
        platform: process.platform,
        arch: process.arch,
        cpuModel: (os.cpus()[0]?.model ?? 'unknown').replace(/\s+/g, ' ').trim(),
        cpuCores: os.cpus().length,
        memoryBytes: os.totalmem(),
        ci: Boolean(process.env.CI),
        commit: gitCommit(),
      },
      config: {
        rateLimitEnabled: false,
        maxRequestsPerBin: Number(CHILD_ENV.MAX_REQUESTS_PER_BIN),
        maxBinBytes: Number(CHILD_ENV.MAX_BIN_BYTES),
        maxRequestBodyBytes: 1_048_576,
        sseHeartbeatSeconds: 20,
        sseMaxBufferedBytes: 1_048_576,
      },
      capture,
      fanout,
    };
  } finally {
    stopServer();
  }

  if (!results) throw new Error('the benchmark did not complete');
  fs.mkdirSync(outDir, { recursive: true });
  const jsonPath = path.join(outDir, `results-${store}.json`);
  const mdPath = path.join(outDir, `results-${store}.md`);
  fs.writeFileSync(jsonPath, `${JSON.stringify(results, null, 2)}\n`);
  fs.writeFileSync(mdPath, renderMarkdown(results));

  console.log(`\n${renderConsoleSummary(results)}\n`);
  console.log(
    `results written to ${path.relative(repoRoot, jsonPath)} and ${path.relative(repoRoot, mdPath)}`,
  );

  if (args.smoke) {
    const failedCaptures = results.capture.reduce(
      (acc, c) => acc + c.errors + c.timeouts + c.non2xx,
      0,
    );
    const lostEvents = results.fanout.reduce(
      (acc, f) => acc + f.sendErrors + f.disconnectedSubscribers + f.subscribersWithLoss,
      0,
    );
    if (failedCaptures > 0 || lostEvents > 0) {
      console.error(
        `smoke run failed: ${failedCaptures} failed captures, ${lostEvents} fan-out problems`,
      );
      return 1;
    }
  }
  return 0;
}

main()
  .then((code) => process.exit(code))
  .catch((err: unknown) => {
    console.error(`benchmark failed: ${err instanceof Error ? err.message : err}`);
    if (serverLogFile) console.error(`\nlast server log lines:\n${tailFile(serverLogFile)}`);
    process.exit(1);
  });
