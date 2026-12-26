# 0006: Request ids are sortable and double as the pagination cursor

Status: accepted

## Context

The request list paginates while new requests keep arriving. Offset pagination skips or repeats
rows as the head of the list moves, and a separate created-at-plus-tiebreaker ordering complicates
every query. The ids themselves were free to choose — they did not have to be bare random values.

## Decision

Request ids start with a millisecond timestamp and a per-process counter, so ordering by id is
ordering by arrival. Pagination uses the id as the cursor ("everything before this one"), which
is stable no matter how many requests land while the user scrolls.

## Consequences

- Listing queries are a simple indexed comparison, in both stores.
- The cursor can never point at a row that moved.
- Ids leak rough arrival times — acceptable, because reading them already requires the management
  token.
- The per-process counter makes collisions impossible within one instance; across instances the
  timestamp plus the random suffix portion keeps collisions negligible for this scope, and
  multi-instance is explicitly out of scope anyway (see 0002).
