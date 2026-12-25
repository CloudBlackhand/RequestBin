# RequestBin

Open-source HTTP request inspector for debugging webhooks and API integrations.

> **Status: Phase 3 of v0.1 (capture engine, management API, PostgreSQL persistence, realtime web dashboard).** Docker Compose, rate limiting and CI come in Phase 4. See `requestbin_brief_para_devin.md` for the full plan.

## What works today

- Create a bin (`POST /api/v1/bins`) and get a capture URL plus a separate management token.
- Capture `GET`, `POST`, `PUT`, `PATCH`, `DELETE`, `OPTIONS` and `HEAD` on `/b/:binId` (and sub-paths) with headers, repeated query parameters, raw body, parsed JSON, content type, source IP and user agent.
- List (cursor-paginated), inspect, clear and delete captured requests with the management token.
- Body, header-count and header-size limits; per-bin request cap; bin TTL; expired and deleted bins stop capturing.
- Sensitive headers (`authorization`, `cookie`, API keys, ...) are redacted in API responses by default.

- Data is persisted in PostgreSQL (Drizzle ORM, SQL migrations in `apps/api/drizzle`, applied on startup). Without `DATABASE_URL` the API falls back to in-memory storage for local experiments.
- A background job purges expired and deleted bins (and their requests) every `CLEANUP_INTERVAL_SECONDS`.

- A web dashboard (`apps/web`, Next.js + Tailwind) to create a bin, copy its URL and a ready-made `curl`, and inspect requests as they arrive: live list with day grouping, pause and filter; query, headers (sensitive values masked, reveal on demand) and body (pretty JSON, raw, form); clear and delete with confirmation; expired, deleted and no-access states; light and dark themes; responsive layout.
- Realtime updates over Server-Sent Events (`GET /api/v1/bins/:binId/events`). The token is sent in the `Authorization` header, never in the URL. Events are fanned out in-process, so this works for a single API instance.

Not implemented yet: rate limiting, Docker Compose, CI.

## Development

Requires Node.js 22+ and pnpm.

```bash
pnpm install
cp .env.example .env   # optional; defaults work for local use
pnpm dev               # API on http://localhost:3001 and dashboard on http://localhost:3000
                       # (set DATABASE_URL for PostgreSQL; otherwise data is in memory)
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

- `pnpm test`: unit and integration tests for the API and shared package, and component tests for the dashboard.
- `pnpm test:e2e`: Playwright browser tests of the whole flow (starts the API and the dashboard on ports 3101 and 3100). Install a browser once with `pnpm --filter @requestbin/web exec playwright install chromium`, or set `PW_CHANNEL=msedge` / `chrome` to use an installed one.

`pnpm test` runs unit tests plus the integration suite against both the in-memory store and a real PostgreSQL engine (PGlite, no Docker needed), including the SQL migrations. To also run against a real server, set `TEST_DATABASE_URL` to a throwaway database; it is truncated between tests.

## Management API

All management routes require `Authorization: Bearer <managementToken>`. Unknown bins and wrong tokens both return `401`.

| Method | Route                                     | Purpose                                                                        |
| ------ | ----------------------------------------- | ------------------------------------------------------------------------------ |
| POST   | `/api/v1/bins`                            | Create a bin (`name?`, `ttlSeconds?`)                                          |
| GET    | `/api/v1/bins/:binId`                     | Bin metadata and request count                                                 |
| DELETE | `/api/v1/bins/:binId`                     | Delete the bin and its requests                                                |
| GET    | `/api/v1/bins/:binId/requests`            | List requests (`limit`, `cursor`), newest first                                |
| DELETE | `/api/v1/bins/:binId/requests`            | Clear request history                                                          |
| GET    | `/api/v1/bins/:binId/requests/:requestId` | Request detail (`?redact=false` returns sensitive headers as-is)               |
| GET    | `/api/v1/bins/:binId/events`              | Server-Sent Events stream: `ready`, `request`, `cleared`, `deleted`, `expired` |
| GET    | `/health`                                 | Health check                                                                   |

Errors use `{ "error": { "code", "message" } }`.

## Security notes

The dashboard link contains the management token in the URL fragment (`#token=...`), which browsers do not send to servers or in referrers; it is stripped from the address bar on load and kept in this browser's `localStorage`. Anyone with that link can read and delete the bin, so treat it like a password. The management API only answers cross-origin requests from `PUBLIC_BASE_URL` (or `CORS_ALLOWED_ORIGINS`). Captured content is always rendered as text, never as HTML.

Captured payloads may contain secrets or personal data. Bin IDs and management tokens are generated with a CSPRNG, tokens are stored only as SHA-256 hashes, and request bodies and tokens are never logged. `X-Forwarded-For` is ignored unless `TRUST_PROXY=true`.

## License

MIT
