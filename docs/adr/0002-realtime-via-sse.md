# 0002: Realtime updates use SSE with in-process fan-out

Status: accepted

## Context

The dashboard needs live updates when requests arrive. The options were polling, WebSockets and
Server-Sent Events. The traffic is strictly one-way (server to dashboard), and the brief asked
for the simplest thing that works through proxies.

## Decision

Updates go over SSE: one `GET /api/v1/bins/:binId/events` stream per viewer, with events fanned
out by an in-process event bus. Publishing never waits on subscribers and never throws — capture
must not depend on who is watching. The management token travels in the authorization header, so
it never appears in URLs or logs.

Because events are not replayed to a reconnecting stream, the protocol is explicit about
resynchronization: the server sends a `ready` event (with the heartbeat interval) when a stream
opens, every client reloads the full request list on `ready`, and a heartbeat ping lets both
sides detect a dead connection. Clients that stop reading are disconnected once a bounded buffer
fills, so a stuck viewer cannot grow server memory.

## Consequences

- No WebSocket library, no upgrade gymnastics, works through proxies that disable buffering.
- Fan-out is cheap: benchmarks show 500 concurrent subscribers receiving every event with
  single-digit millisecond latencies (see `docs/benchmarks.md`).
- The single instance owns all its streams, so scaling to several API instances would require a
  shared bus (for example PostgreSQL `LISTEN/NOTIFY`). That is deliberately out of scope; the
  bus is an implementation detail behind a small interface if it ever changes.
- Clients carry the cost of reconciliation after a reconnect, not the server.
