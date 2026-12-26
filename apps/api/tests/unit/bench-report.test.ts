import { describe, expect, it } from 'vitest';
import {
  formatCaptureMs,
  formatInt,
  formatKiB,
  formatMs,
  formatPercent,
  parseBenchArgs,
  percentileStats,
  renderConsoleSummary,
  renderMarkdown,
  type BenchResults,
} from '../../scripts/bench-report';

describe('percentileStats', () => {
  it('returns null for an empty sample set', () => {
    expect(percentileStats([])).toBeNull();
  });

  it('reports the single sample at every percentile', () => {
    expect(percentileStats([5])).toEqual({
      count: 1,
      avg: 5,
      min: 5,
      max: 5,
      p50: 5,
      p97_5: 5,
      p99: 5,
    });
  });

  it('uses the nearest rank over sorted samples', () => {
    const samples = Array.from({ length: 100 }, (_, i) => i + 1);
    const stats = percentileStats(samples)!;
    expect(stats.count).toBe(100);
    expect(stats.min).toBe(1);
    expect(stats.max).toBe(100);
    expect(stats.avg).toBe(50.5);
    expect(stats.p50).toBe(50);
    expect(stats.p97_5).toBe(98);
    expect(stats.p99).toBe(99);
  });

  it('sorts unsorted input without mutating it', () => {
    const samples = [9, 1, 5, 3, 7];
    const stats = percentileStats(samples)!;
    expect(stats.min).toBe(1);
    expect(stats.max).toBe(9);
    expect(stats.p50).toBe(5);
    expect(samples).toEqual([9, 1, 5, 3, 7]);
  });
});

describe('formatting helpers', () => {
  it('formats milliseconds adaptively', () => {
    expect(formatMs(0.4321)).toBe('0.43');
    expect(formatMs(4.321)).toBe('4.32');
    expect(formatMs(43.21)).toBe('43.2');
    expect(formatMs(432.1)).toBe('432');
  });

  it('marks capture latencies below the histogram resolution', () => {
    expect(formatCaptureMs(0)).toBe('<1');
    expect(formatCaptureMs(0.4)).toBe('<1');
    expect(formatCaptureMs(12.34)).toBe('12.3');
  });

  it('formats integers with thousand separators', () => {
    expect(formatInt(999)).toBe('999');
    expect(formatInt(1234567)).toBe('1,234,567');
  });

  it('formats byte counts as KiB', () => {
    expect(formatKiB(1024)).toBe('1 KiB');
    expect(formatKiB(65536)).toBe('64 KiB');
  });

  it('formats fractions as percentages', () => {
    expect(formatPercent(0)).toBe('0%');
    expect(formatPercent(0.004)).toBe('0.4%');
    expect(formatPercent(1)).toBe('100%');
  });
});

describe('parseBenchArgs', () => {
  it('defaults to a full run', () => {
    expect(parseBenchArgs([])).toEqual({ smoke: false, help: false });
  });

  it('accepts --smoke', () => {
    expect(parseBenchArgs(['--smoke'])).toEqual({ smoke: true, help: false });
  });

  it('accepts --help and -h', () => {
    expect(parseBenchArgs(['--help']).help).toBe(true);
    expect(parseBenchArgs(['-h']).help).toBe(true);
  });

  it('rejects unknown arguments', () => {
    expect(() => parseBenchArgs(['--fast'])).toThrow(/unknown/i);
  });
});

function fixture(): BenchResults {
  return {
    version: 1,
    store: 'memory',
    smoke: false,
    startedAt: '2026-12-26T10:00:00.000Z',
    finishedAt: '2026-12-26T10:02:00.000Z',
    environment: {
      node: 'v22.12.0',
      platform: 'linux',
      arch: 'x64',
      cpuModel: 'Test CPU',
      cpuCores: 4,
      memoryBytes: 16 * 1024 ** 3,
      ci: true,
      commit: 'abc123',
    },
    config: {
      rateLimitEnabled: false,
      maxRequestsPerBin: 100000,
      maxBinBytes: 1073741824,
      maxRequestBodyBytes: 1048576,
      sseHeartbeatSeconds: 20,
      sseMaxBufferedBytes: 1048576,
    },
    capture: [
      {
        bodyBytes: 1024,
        connections: 50,
        durationSeconds: 10,
        requestsTotal: 42000,
        requestsPerSecond: 4200,
        errors: 0,
        timeouts: 0,
        non2xx: 0,
        latencyMs: { count: 42000, avg: 11.2, min: 1, max: 90, p50: 10, p97_5: 30, p99: 40 },
      },
    ],
    fanout: [
      {
        subscribers: 100,
        eventsSent: 200,
        sendErrors: 0,
        pacePerSecond: 20,
        deliveriesExpected: 20000,
        deliveriesReceived: 20000,
        lossFraction: 0,
        subscribersWithLoss: 0,
        worstSubscriberLoss: 0,
        disconnectedSubscribers: 0,
        latencyMs: { count: 20000, avg: 3.1, min: 1, max: 20, p50: 3, p97_5: 8, p99: 10 },
      },
    ],
  };
}

describe('renderMarkdown', () => {
  it('renders environment, capture and fan-out sections', () => {
    const md = renderMarkdown(fixture());
    expect(md).toContain('Test CPU');
    expect(md).toContain('v22.12.0');
    expect(md).toContain('memory');
    expect(md).toContain('1 KiB');
    expect(md).toContain('42,000');
    expect(md).toContain('| p50 |');
    expect(md).toContain('| 100 | 200 | 20,000 / 20,000 | 0% |');
  });

  it('marks missing fan-out latency when nothing was delivered', () => {
    const results = fixture();
    results.fanout[0]!.deliveriesReceived = 0;
    results.fanout[0]!.latencyMs = null;
    const md = renderMarkdown(results);
    expect(md).toContain('n/a');
  });
});

describe('renderConsoleSummary', () => {
  it('summarizes each phase on its own line', () => {
    const out = renderConsoleSummary(fixture());
    expect(out).toContain('capture');
    expect(out).toContain('1 KiB');
    expect(out).toContain('fan-out');
    expect(out).toContain('100 subscribers');
  });
});
