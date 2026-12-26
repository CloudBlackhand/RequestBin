# 0001: Storage sits behind a small synchronous interface

Status: accepted

## Context

RequestBin has two deployment shapes: local use, where asking for a PostgreSQL server would kill
adoption, and self-hosted production, where durability matters. Writing capture code directly
against either store would couple the hot path to one of them and make the other impossible.

## Decision

All persistence goes through `BinStore` (`apps/api/src/modules/storage/types.ts`): a small,
synchronous-looking interface with two implementations — in-memory (used when `DATABASE_URL` is
unset) and PostgreSQL. Both implementations run the same contract test suite, so behavior cannot
silently drift between them. Integration tests additionally run against PGlite (PostgreSQL in
WebAssembly) with the real migrations, and against a real server when `TEST_DATABASE_URL` is set.

## Consequences

- Local development and most tests need zero infrastructure.
- Anything the interface cannot express becomes a conscious extension of the contract rather than
  a leak of one implementation into call sites.
- The interface deliberately does not model multi-instance coordination; the PostgreSQL
  implementation is free to use transactions and advisory locks behind the same methods.
- SQLite was considered as the embedded option and rejected: it would have meant either a third
  implementation or a dialect compromise in the single one, and in-memory is the better fit for
  the "try it now" use case anyway.
