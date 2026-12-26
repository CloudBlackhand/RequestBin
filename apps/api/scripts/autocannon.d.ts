/**
 * Minimal types for the programmatic autocannon API (the package ships none).
 * Covers only what bench.ts uses; the real result object carries more fields.
 */
declare module 'autocannon' {
  export interface AutocannonOptions {
    url: string;
    method?: string;
    connections?: number;
    duration?: number;
    body?: string | Buffer;
    headers?: Record<string, string>;
    pipelining?: number;
    timeout?: number;
  }

  export interface HistogramStats {
    average: number;
    mean: number;
    stddev: number;
    min: number;
    max: number;
    total: number;
    totalCount: number;
    p50: number;
    p97_5: number;
    p99: number;
  }

  export interface AutocannonResult {
    duration: number;
    errors: number;
    timeouts: number;
    non2xx: number;
    resets: number;
    latency: HistogramStats;
    requests: HistogramStats & { sent: number };
    throughput: HistogramStats;
  }

  function autocannon(options: AutocannonOptions): Promise<AutocannonResult>;
  export default autocannon;
}
