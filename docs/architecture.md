# Architecture

RequestBin is a small modular monolith: one API process, one PostgreSQL database, one Next.js dashboard.

```mermaid
flowchart TD
    S[Webhook sender / curl] --> C[Capture route /b/:binId]
    C --> RL[Rate limits + size limits]
    RL --> CS[Capture service]
    CS --> DB[(PostgreSQL)]
    CS --> BUS[Event bus]
    CS --> R[200 to sender]
    D[Dashboard apps/web] --> M[Management API /api/v1]
    M --> DB
    BUS --> SSE[SSE stream]
    SSE --> D
    J[Retention job] --> DB
```

## Layout

```
apps/api            Fastify API (TypeScript)
  src/modules/bins        create, authorize, expire, delete bins; management routes
  src/modules/capture     public capture route, normalisation, capture service
  src/modules/requests    list/detail queries and serializers
  src/modules/realtime    in-process event bus and the SSE route
  src/modules/storage     BinStore/TeamStore interfaces, in-memory and PostgreSQL stores, retention jobs
  src/modules/audit       Audit-log writes (who did what, never secrets or bodies)
                          bins/shares.ts is the read-only share-link capability: hashed, expiring,
                          revocable tokens that only read, always with credentials redacted
  src/db                  Drizzle schema, client and migration runner
  drizzle/                generated SQL migrations
apps/web            Next.js dashboard (App Router, Tailwind)
packages/shared     API types, request-redaction helper, input schemas, SSE parser
packages/cli        The requestbin command line tool (create, listen, inspect, replay)
docs/               API reference, OpenAPI document, this file
infra/docker/       Dockerfile (api and web targets)
```

## Decisions worth knowing

The significant ones are recorded as ADRs in [adr/](adr/README.md); this is the short tour.

- **Capture path stays small.** A capture does: rate-limit check, body read (as a `Buffer`, any content type), normalise, one transactional write (writers to the same bin queue on a transaction-scoped advisory lock, so the request and byte caps stay exact under concurrency), a fire-and-forget event publish, response. Nothing waits on dashboard clients. If the write fails the sender gets a `500`.
- **Two credentials.** The bin id (capture) and the management token (read/delete) are independent random values. Only the token's SHA-256 hash is stored, and comparison is constant-time. Unknown bins and wrong tokens take the same path and return the same error.
- **Storage behind an interface.** `BinStore` has an in-memory implementation (used when `DATABASE_URL` is unset) and a PostgreSQL one. Both run the same contract test suite. The integration tests also run against PGlite (PostgreSQL compiled to WebAssembly) with the real migrations, and against a real server when `TEST_DATABASE_URL` is set.
- **Sortable request ids.** Request ids start with a millisecond timestamp and a per-process counter, so ordering by id is ordering by arrival. Pagination uses the id as the cursor, which is stable while new requests arrive.
- **Faithful bodies.** The raw body is kept byte-exact (text, or base64 when it is not valid UTF-8). Parsing never replaces the raw value.
- **Retention.** Bins expire after their TTL (default 24 h, max 7 d). A background job purges expired and deleted bins; a bin also keeps at most `MAX_REQUESTS_PER_BIN` requests and `MAX_BIN_BYTES` of bodies, dropping the oldest first. Deleting a bin soft-deletes it first, so the owner sees "deleted" rather than "unauthorized" until the job removes it.
- **Realtime via SSE.** One-way, simple, works through proxies that disable buffering. The token travels in a header (the client uses `fetch` streaming), so it never appears in URLs or logs. Events are not replayed after a reconnect. Instead every client reloads the list when `ready` arrives and reconciles it (so requests captured before the stream opened are found and removed ones disappear), and drops a connection that stops sending pings. Events are fanned out in memory and, when there is a PostgreSQL database, also announced to the other API instances over `LISTEN/NOTIFY` (`realtime/distributed-bus.ts`, `realtime/pg-notify-channel.ts`). A NOTIFY payload is capped at 8 kB and a request summary can be larger, so the message is only a reference (bin id, event type, request id); the receiving instance reads the summary from the database, and only if one of its streams is watching that bin. Notifications are sent one at a time so they are committed (and thus delivered) in the order they were published. Messages are handled one at a time in arrival order, an instance ignores its own, a request whose row is already gone when its reference is read (cleared, or dropped by retention) is skipped — the end state stays correct because every stream resynchronises on reconnect — and a backlog past 1000 or a lost listening connection makes the instance close its streams so clients resynchronise, the same recovery as any other dropped connection. Migrations take a session-level advisory lock, so instances started together do not run them at once. Rate limits stay per instance: a shared counter would put a database write on every capture request, including flood traffic.
- **The dashboard link is a bearer credential.** It carries the token in the URL fragment, which browsers never send to servers or referrers. The page strips it from the address bar and keeps it in `localStorage`.
- **Inert rendering.** Captured data reaches the DOM only as React text nodes (no `dangerouslySetInnerHTML` for captured content); JSON highlighting is done by a tokenizer that emits `<span>` text. The dashboard also sends a Content-Security-Policy.
- **Logs.** Request logs contain the method and the route template only: no URLs (they hold bin ids), query strings, headers, bodies or tokens. A test enforces it.

## Not built

Accounts, billing, server-side forwarding or replay (replay runs from the user's machine, through the CLI or a copied `curl`), retries, custom domains, shared rate limits across instances, per-user quotas.
