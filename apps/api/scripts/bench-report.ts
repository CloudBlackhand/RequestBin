/**
 * Pure helpers for the benchmark: percentile math, number formatting and the
 * markdown/console reports. Everything here is unit-tested; the orchestration
 * lives in bench.ts.
 */

export interface PercentileStats {
  count: number;
  avg: number;
  min: number;
  max: number;
  p50: number;
  p97_5: number;
  p99: number;
}

/** Nearest-rank percentiles over a copy of the samples; null when there is nothing to measure. */
export function percentileStats(samples: readonly number[]): PercentileStats | null {
  if (samples.length === 0) return null;
  const sorted = [...samples].sort((a, b) => a - b);
  const rank = (p: number) => sorted[Math.max(0, Math.ceil((p / 100) * sorted.length) - 1)]!;
  const sum = sorted.reduce((acc, v) => acc + v, 0);
  return {
    count: sorted.length,
    avg: sum / sorted.length,
    min: sorted[0]!,
    max: sorted[sorted.length - 1]!,
    p50: rank(50),
    p97_5: rank(97.5),
    p99: rank(99),
  };
}

export function formatMs(value: number): string {
  if (value >= 100) return String(Math.round(value));
  if (value >= 10) return value.toFixed(1);
  return value.toFixed(2);
}

/**
 * autocannon's latency histogram cannot resolve below one millisecond and reports faster
 * responses as zero, so sub-millisecond readings are shown as "<1" rather than a fake precise zero.
 */
export function formatCaptureMs(value: number): string {
  return value < 1 ? '<1' : formatMs(value);
}

export function formatInt(value: number): string {
  return Math.round(value)
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

export function formatKiB(bytes: number): string {
  return `${Math.round(bytes / 1024)} KiB`;
}

export function formatPercent(fraction: number): string {
  const pct = fraction * 100;
  if (pct === 0) return '0%';
  if (pct === 100) return '100%';
  return `${pct < 10 ? pct.toFixed(1) : Math.round(pct)}%`;
}

export interface CapturePhaseResult {
  bodyBytes: number;
  connections: number;
  durationSeconds: number;
  requestsTotal: number;
  requestsPerSecond: number;
  errors: number;
  timeouts: number;
  non2xx: number;
  latencyMs: PercentileStats;
}

export interface FanoutPhaseResult {
  subscribers: number;
  eventsSent: number;
  sendErrors: number;
  pacePerSecond: number;
  deliveriesExpected: number;
  deliveriesReceived: number;
  lossFraction: number;
  subscribersWithLoss: number;
  worstSubscriberLoss: number;
  disconnectedSubscribers: number;
  latencyMs: PercentileStats | null;
}

export interface BenchResults {
  version: 1;
  store: 'memory' | 'postgres';
  smoke: boolean;
  startedAt: string;
  finishedAt: string;
  environment: {
    node: string;
    platform: string;
    arch: string;
    cpuModel: string;
    cpuCores: number;
    memoryBytes: number;
    ci: boolean;
    commit: string | null;
  };
  config: {
    rateLimitEnabled: boolean;
    maxRequestsPerBin: number;
    maxBinBytes: number;
    maxRequestBodyBytes: number;
    sseHeartbeatSeconds: number;
    sseMaxBufferedBytes: number;
  };
  capture: CapturePhaseResult[];
  fanout: FanoutPhaseResult[];
}

export interface BenchArgs {
  smoke: boolean;
  help: boolean;
}

export function parseBenchArgs(argv: readonly string[]): BenchArgs {
  const args: BenchArgs = { smoke: false, help: false };
  for (const arg of argv) {
    if (arg === '--smoke') args.smoke = true;
    else if (arg === '--help' || arg === '-h') args.help = true;
    else throw new Error(`Unknown argument: ${arg} (use --smoke or --help)`);
  }
  return args;
}

function latencyCells(
  stats: PercentileStats | null,
  format: (value: number) => string = formatMs,
): string {
  if (!stats) return 'n/a';
  return `${format(stats.p50)} / ${format(stats.p97_5)} / ${format(stats.p99)}`;
}

/** One markdown row per phase, latencies as p50 / p97.5 / p99 milliseconds. */
function captureRows(results: BenchResults): string {
  return results.capture
    .map(
      (c) =>
        `| ${formatKiB(c.bodyBytes)} | ${c.connections} | ${formatInt(c.requestsTotal)} | ` +
        `${formatInt(c.requestsPerSecond)} | ${formatCaptureMs(c.latencyMs.p50)} | ` +
        `${formatCaptureMs(c.latencyMs.p97_5)} | ${formatCaptureMs(c.latencyMs.p99)} | ${formatCaptureMs(c.latencyMs.max)} | ` +
        `${c.errors + c.timeouts + c.non2xx} |`,
    )
    .join('\n');
}

function fanoutRows(results: BenchResults): string {
  return results.fanout
    .map((f) => {
      const latency = f.latencyMs;
      return (
        `| ${f.subscribers} | ${formatInt(f.eventsSent)} | ${formatInt(f.deliveriesReceived)} / ` +
        `${formatInt(f.deliveriesExpected)} | ${formatPercent(f.lossFraction)} | ` +
        `${latency ? formatMs(latency.p50) : 'n/a'} | ${latency ? formatMs(latency.p97_5) : 'n/a'} | ` +
        `${latency ? formatMs(latency.p99) : 'n/a'} | ${latency ? formatMs(latency.max) : 'n/a'} | ` +
        `${f.disconnectedSubscribers} |`
      );
    })
    .join('\n');
}

function humanBytes(bytes: number): string {
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(0)} GiB`;
  if (bytes >= 1024 ** 2) return `${(bytes / 1024 ** 2).toFixed(0)} MiB`;
  return formatKiB(bytes);
}

export function renderMarkdown(results: BenchResults): string {
  const { environment: env, config } = results;
  const memoryGiB = (env.memoryBytes / 1024 ** 3).toFixed(0);
  return `# Benchmark results (${results.store} store${results.smoke ? ', smoke' : ''})

- Date: ${results.startedAt}
- Machine: ${env.cpuModel}, ${env.cpuCores} cores, ${memoryGiB} GiB RAM, ${env.platform}/${env.arch}, Node ${env.node}
- Commit: ${env.commit ?? 'unknown'}${env.ci ? '\n- Ran in CI' : ''}

## Capture throughput

Sustained load against \`POST /b/:binId\` with JSON bodies. Latencies in milliseconds;
the load generator cannot resolve below 1 ms, so faster percentiles read \`<1\`.

| Body | Connections | Requests | Req/s (avg) | p50 | p97.5 | p99 | max | Failed |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
${captureRows(results)}

## SSE fan-out

Each event is fanned out to every subscriber; latency is the time from the server stamping the
capture (\`receivedAt\`) to the event reaching the subscriber, in milliseconds.

| Subscribers | Events sent | Deliveries | Loss | p50 | p97.5 | p99 | max | Streams dropped |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
${fanoutRows(results)}

## Configuration

Rate limiting disabled, at most ${formatInt(config.maxRequestsPerBin)} requests per bin,
bin byte cap ${humanBytes(config.maxBinBytes)}, body cap ${humanBytes(config.maxRequestBodyBytes)},
SSE heartbeat ${config.sseHeartbeatSeconds}s, SSE buffer cap ${humanBytes(config.sseMaxBufferedBytes)}.
`;
}

export function renderConsoleSummary(results: BenchResults): string {
  const lines: string[] = [];
  for (const c of results.capture) {
    lines.push(
      `capture ${formatKiB(c.bodyBytes)} x${c.connections}: ${formatInt(c.requestsPerSecond)} req/s avg, ` +
        `${formatInt(c.requestsTotal)} requests, latency ms p50/p97.5/p99 ${latencyCells(c.latencyMs, formatCaptureMs)}, ` +
        `${c.errors + c.timeouts + c.non2xx} failed`,
    );
  }
  for (const f of results.fanout) {
    lines.push(
      `fan-out ${f.subscribers} subscribers: ${formatInt(f.deliveriesReceived)}/${formatInt(f.deliveriesExpected)} ` +
        `delivered (${formatPercent(f.lossFraction)} lost), latency ms p50/p97.5/p99 ${latencyCells(f.latencyMs)}, ` +
        `${f.disconnectedSubscribers} streams dropped`,
    );
  }
  return lines.join('\n');
}
