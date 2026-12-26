# 0004: Bin caps stay exact with a per-bin advisory lock

Status: accepted

## Context

Every bin enforces two caps: a maximum number of requests and a maximum sum of body bytes, with
the oldest requests dropped first. Checking the count and inserting in separate steps races under
concurrency: fifty parallel captures could all pass the check and overshoot the cap. The
alternatives were loose caps ("approximately N requests"), per-process serialization, or making
the database enforce the invariant.

## Decision

The PostgreSQL store writes each capture inside one transaction that takes a transaction-scoped
advisory lock keyed by the bin. The lock serializes writers to the same bin, so the cap check and
the eviction are exact; writers to different bins take different locks and proceed in parallel.
The in-memory store is single-threaded by construction and needs nothing.

## Consequences

- Caps are exact, always — including under load tests designed to break them.
- The trade-off is measured: one hot bin's throughput is bounded by the serialized durable write
  (about 5-6 ms on the CI PostgreSQL container, roughly 170 captures per second — see
  `docs/benchmarks.md`). Independent bins still write in parallel, so instance throughput scales
  with bin count, not with one bin's lock.
- If a future requirement demands more single-bin throughput than durable writes allow, the
  honest answers are batching or relaxing the exactness — both are visible in this trade-off and
  neither is free. Do not remove the lock without answering why the caps may now overshoot.
