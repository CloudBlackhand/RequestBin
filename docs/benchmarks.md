# Benchmarks

How the API behaves under sustained load, measured with `pnpm bench`. The benchmark spawns the
server as a child process, drives real HTTP traffic against it on loopback, and writes a machine
readable report plus a markdown summary to `bench/out/`.

```bash
pnpm bench            # full run, in-memory store (~1 minute)
pnpm bench --smoke    # short validation run (~15 seconds), fails if anything is lost
DATABASE_URL=postgresql://... pnpm bench    # benchmark the PostgreSQL store
```

Two stores are measured because they are the two deployment shapes: in-memory for local use,
PostgreSQL for self-hosted production. The numbers are not comparable across machines — what
matters is the order of magnitude and the ratio between configurations on the same machine.

## What is measured

**Capture throughput.** [autocannon](https://github.com/mcollina/autocannon) drives
`POST /b/:binId` with JSON bodies of 1 KiB and 64 KiB, 50 open connections, 10 seconds per phase,
after a warm-up. Reported: total and average requests per second, latency percentiles, and how
many requests failed (non-2xx, error or timeout — always zero in healthy runs).

**SSE fan-out.** 100 and then 500 subscribers open `/api/v1/bins/:binId/events` on a fresh bin.
200 requests are then captured at a steady 20 per second. For every delivery, latency is the time
from the server stamping the capture (`receivedAt`, before the write) to the event reaching the
subscriber; both clocks are the same machine. Loss is any captured request a subscriber never
sees; a dropped stream is one the server or the network ended early. This is the dashboard's
update path, so it answers "how many live viewers can a bin take before events lag or vanish".

## Test conditions

- The server runs exactly as in production, per-request logging included, with one exception:
  **rate limiting is disabled**. The limiter is a policy knob (a single IP is normally capped far
  below these numbers); what is measured here is the capacity of the capture, storage and fan-out
  path itself.
- Bin caps are raised to 100,000 requests and 1 GiB per bin so eviction does not dominate the
  measurement, and each phase starts from a fresh bin. Everything else uses the defaults:
  1 MiB body cap, 20 s SSE heartbeat, 1 MiB per-stream buffer.
- Percentiles are p50 / p97.5 / p99. Capture latencies come out of autocannon's HDR histogram,
  which cannot resolve below 1 ms — percentiles faster than that read `<1` rather than a fake
  zero. Fan-out latencies have 1 ms clock resolution on both ends.
- Everything is loopback HTTP on one machine: no network latency, no TLS, one API instance,
  in-process event bus. Absolute numbers flatter the app compared to a real deployment; treat
  them as a capacity ceiling and as a regression alarm, not as a promise.

## Results

### Development machine — in-memory store

AMD Ryzen 7 9700X (16 cores), 31 GiB RAM, Windows 11, Node 22.12. December 2026.

| Body   | Connections | Requests | Req/s (avg) |  p50 | p97.5 |  p99 |  max | Failed |
| ------ | ----------: | -------: | ----------: | ---: | ----: | ---: | ---: | -----: |
| 1 KiB  |          50 |   84,944 |       8,494 | 5.00 |  11.0 | 12.0 | 29.0 |      0 |
| 64 KiB |          50 |   34,209 |       3,421 | 12.0 |  27.0 | 31.0 | 55.0 |      0 |

| Subscribers | Events sent |        Deliveries | Loss |  p50 | p97.5 |  p99 |  max | Streams dropped |
| ----------: | ----------: | ----------------: | ---: | ---: | ----: | ---: | ---: | --------------: |
|         100 |         200 |   20,000 / 20,000 |   0% | 2.00 |  3.00 | 3.00 | 4.00 |               0 |
|         500 |         200 | 100,000 / 100,000 |   0% | 5.00 |  8.00 | 9.00 | 10.0 |               0 |

Fan-out scales linearly with subscribers and holds up well: half a million event deliveries
(500 subscribers x 200 events, plus the tail latency of each) with nothing lost and single-digit
millisecond latencies. Capture throughput is bounded by the event loop doing the write, the
fan-out publish and two log lines per request — all on one thread, as designed.

### CI runner — PostgreSQL 17 vs in-memory

GitHub Actions `ubuntu-latest` (AMD EPYC 9V74, 4 cores, 16 GiB RAM), PostgreSQL 17 service
container, Node 22.24, commit `b663448`. December 2026.

In-memory store, same runner for comparison:

| Body   | Connections | Requests | Req/s (avg) |  p50 | p97.5 |  p99 |  max | Failed |
| ------ | ----------: | -------: | ----------: | ---: | ----: | ---: | ---: | -----: |
| 1 KiB  |          50 |   57,937 |       5,268 | 9.00 |  15.0 | 18.0 | 33.0 |      0 |
| 64 KiB |          50 |   18,024 |       1,639 | 27.0 |  55.0 | 73.0 |  132 |      0 |

PostgreSQL 17:

| Body   | Connections | Requests | Req/s (avg) | p50 | p97.5 | p99 | max | Failed |
| ------ | ----------: | -------: | ----------: | --: | ----: | --: | --: | -----: |
| 1 KiB  |          50 |    1,940 |         176 | 220 |   678 | 803 | 904 |      0 |
| 64 KiB |          50 |    1,330 |         133 | 361 |   624 | 638 | 682 |      0 |

| Store     | Subscribers | Events sent |        Deliveries | Loss |  p50 | p97.5 |  p99 |  max | Streams dropped |
| --------- | ----------: | ----------: | ----------------: | ---: | ---: | ----: | ---: | ---: | --------------: |
| memory    |         100 |         200 |   20,000 / 20,000 |   0% | 2.00 |  4.00 | 5.00 | 11.0 |               0 |
| memory    |         500 |         200 | 100,000 / 100,000 |   0% | 8.00 |  15.0 | 16.0 | 18.0 |               0 |
| postgres  |         100 |         200 |   20,000 / 20,000 |   0% | 11.0 |  28.0 | 41.0 | 67.0 |               0 |
| postgres  |         500 |         200 | 100,000 / 100,000 |   0% | 19.0 |   117 |  167 |  222 |               0 |

The capture gap is structural, not a regression: writes to the same bin serialize on a
transaction-scoped advisory lock (that is what keeps the request and byte caps exact under
concurrency), so one hot bin's throughput is bounded by a single write's round trips, durable
commit included — about 5-6 ms on the CI container, or ~170 captures per second, with the 50
connections queuing behind the lock. This bounds one hot bin, not the instance: independent bins
take different locks and write in parallel. The fan-out latencies under PostgreSQL include that
same queue, because `receivedAt` is stamped before the write; even so, every one of the 120,000
deliveries arrived, none of the streams dropped.

## Reproducing

```bash
pnpm install
pnpm bench                              # memory store, writes bench/out/results-memory.{json,md}
createdb requestbin_bench               # any scratch PostgreSQL database
DATABASE_URL=postgresql://postgres:postgres@localhost:5432/requestbin_bench pnpm bench
```

Every run drops four files in `bench/out/` (git-ignored): the JSON report with full detail, the
markdown summary, and the server log per store. The report embeds the commit hash, the machine
and the exact configuration, so results stay comparable over time.

In CI, every pull request smoke-tests the benchmark script itself against both stores (a short
run that must deliver every event). The full numbers come from the **Benchmarks** workflow,
triggered manually: _Actions → Benchmarks → Run workflow_. It benchmarks both stores and
publishes the markdown reports to the job summary and as artifacts. When a run represents the
current state of `main`, copy its tables into this page.
