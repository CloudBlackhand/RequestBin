# RequestBin

Open-source HTTP request inspector for debugging webhooks and API integrations.

> **Status: Phase 2 of v0.1 (capture engine, management API, PostgreSQL persistence).** There is no dashboard yet. See `requestbin_brief_para_devin.md` for the full plan.

## What works today

- Create a bin (`POST /api/v1/bins`) and get a capture URL plus a separate management token.
- Capture `GET`, `POST`, `PUT`, `PATCH`, `DELETE`, `OPTIONS` and `HEAD` on `/b/:binId` (and sub-paths) with headers, repeated query parameters, raw body, parsed JSON, content type, source IP and user agent.
- List (cursor-paginated), inspect, clear and delete captured requests with the management token.
- Body, header-count and header-size limits; per-bin request cap; bin TTL; expired and deleted bins stop capturing.
- Sensitive headers (`authorization`, `cookie`, API keys, ...) are redacted in API responses by default.

- Data is persisted in PostgreSQL (Drizzle ORM, SQL migrations in `apps/api/drizzle`, applied on startup). Without `DATABASE_URL` the API falls back to in-memory storage for local experiments.
- A background job purges expired and deleted bins (and their requests) every `CLEANUP_INTERVAL_SECONDS`.

Not implemented yet: rate limiting, dashboard, realtime updates, Docker Compose, CI.

## Development

Requires Node.js 22+ and pnpm.

```bash
pnpm install
cp .env.example .env   # optional; defaults work for local use
pnpm dev               # API on http://localhost:3001 (set DATABASE_URL for PostgreSQL)
pnpm --filter @requestbin/api db:migrate   # apply migrations manually
pnpm --filter @requestbin/api db:generate  # generate a migration after editing src/db/schema.ts
pnpm lint && pnpm typecheck && pnpm test && pnpm build
```

## Try it

```bash
curl -s -X POST localhost:3001/api/v1/bins -H 'content-type: application/json' -d '{"name":"demo"}'
# -> { "id": "bin_...", "captureUrl": "...", "managementToken": "mgt_...", ... }

curl -X POST "http://localhost:3001/b/<BIN_ID>?source=local" \
  -H "Content-Type: application/json" -d '{"event":"payment.succeeded"}'

curl -s "http://localhost:3001/api/v1/bins/<BIN_ID>/requests" \
  -H "Authorization: Bearer <MANAGEMENT_TOKEN>"
```

## Tests

`pnpm test` runs unit tests plus the integration suite against both the in-memory store and a real PostgreSQL engine (PGlite, no Docker needed), including the SQL migrations. To also run against a real server, set `TEST_DATABASE_URL` to a throwaway database; it is truncated between tests.

## Management API

All management routes require `Authorization: Bearer <managementToken>`. Unknown bins and wrong tokens both return `401`.

| Method | Route                                     | Purpose                                                          |
| ------ | ----------------------------------------- | ---------------------------------------------------------------- |
| POST   | `/api/v1/bins`                            | Create a bin (`name?`, `ttlSeconds?`)                            |
| GET    | `/api/v1/bins/:binId`                     | Bin metadata and request count                                   |
| DELETE | `/api/v1/bins/:binId`                     | Delete the bin and its requests                                  |
| GET    | `/api/v1/bins/:binId/requests`            | List requests (`limit`, `cursor`), newest first                  |
| DELETE | `/api/v1/bins/:binId/requests`            | Clear request history                                            |
| GET    | `/api/v1/bins/:binId/requests/:requestId` | Request detail (`?redact=false` returns sensitive headers as-is) |
| GET    | `/health`                                 | Health check                                                     |

Errors use `{ "error": { "code", "message" } }`.

## Security notes

Captured payloads may contain secrets or personal data. Bin IDs and management tokens are generated with a CSPRNG, tokens are stored only as SHA-256 hashes, and request bodies and tokens are never logged. `X-Forwarded-For` is ignored unless `TRUST_PROXY=true`.

## License

MIT
