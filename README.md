# RequestBin

Open-source HTTP request inspector for debugging webhooks and API integrations.

Create a temporary endpoint, point a webhook at it (or `curl` it), and see exactly what arrived: method, query, headers and body, live.

![Dashboard](docs/screenshots/dashboard.png)

<details>
<summary>Dark theme and home page</summary>

![Dashboard, dark](docs/screenshots/dashboard-dark.png)
![Home](docs/screenshots/home.png)

</details>

## Features

- **Bins**: create a temporary endpoint with a cryptographically random id and an optional name and TTL (default 24 h, max 7 d). Expiry is shown in the dashboard; expired and deleted bins stop accepting requests.
- **Faithful capture**: `GET`, `POST`, `PUT`, `PATCH`, `DELETE`, `OPTIONS` and `HEAD` on `/b/:binId` (and sub-paths). Repeated headers and query parameters are preserved, the body is stored byte-exact (base64 for non-UTF-8), and valid JSON is parsed in addition to, never instead of, the raw body.
- **Live dashboard** (Next.js): requests appear as they arrive over Server-Sent Events; filter, pause, and group by day; inspect query, headers and body (pretty JSON, form, raw); copy the URL, a ready-made `curl`, headers or body; clear history or delete the bin. Light and dark themes, responsive layout.
- **Safe by default**: separate capture and management credentials, sensitive headers masked unless you reveal them, captured content rendered as text only, request/header/body limits, rate limiting, automatic retention cleanup, secrets never logged. See [Security and privacy](#security-and-privacy).
- **Self-hostable**: PostgreSQL persistence with migrations, Docker Compose, an OpenAPI document, and CI.

## Quick start (Docker Compose)

```bash
docker compose up --build
```

- Dashboard: http://localhost:3000
- API and capture URLs: http://localhost:3001

Open the dashboard, click **Create a bin**, and send a request to the URL it shows:

```bash
curl -X POST "http://localhost:3001/b/<BIN_ID>?source=local" \
  -H "Content-Type: application/json" \
  -d '{"event":"payment.succeeded","id":"evt_123","amount":4990,"currency":"BRL"}'
```

To serve it from another host, set `PUBLIC_BASE_URL` and `API_BASE_URL` (the dashboard's API URL is baked in at build time, so rebuild after changing it) and `POSTGRES_PASSWORD`; see [`.env.example`](.env.example).

## Local development

Requires Node.js 22+ and pnpm (`corepack enable` picks up the pinned version).

```bash
pnpm install
cp .env.example .env     # optional; every value has a default
pnpm dev                 # API on :3001, dashboard on :3000
```

Without `DATABASE_URL` the API keeps data in memory (lost on restart). To use PostgreSQL, uncomment `DATABASE_URL` in `.env`; migrations are applied on startup (or run `pnpm --filter @requestbin/api db:migrate`). After editing `apps/api/src/db/schema.ts`, run `pnpm --filter @requestbin/api db:generate`.

```bash
pnpm format:check && pnpm lint && pnpm typecheck && pnpm test && pnpm build
pnpm test:e2e            # Playwright; set PW_CHANNEL=msedge or chrome to use an installed browser,
                         # or run `pnpm --filter @requestbin/web exec playwright install chromium`
```

`pnpm test` runs the integration suite against the in-memory store and a real PostgreSQL engine (PGlite, no Docker needed) using the real migrations. Set `TEST_DATABASE_URL` to also run it against a PostgreSQL server (the database is truncated between tests).

## Configuration

All settings are environment variables, validated at startup (the API refuses to start with a clear message if one is invalid).

| Variable                                            | Default                  | Purpose                                                                    |
| --------------------------------------------------- | ------------------------ | -------------------------------------------------------------------------- |
| `PORT`, `HOST`                                      | `3001`, `0.0.0.0`        | API listen address                                                         |
| `DATABASE_URL`                                      | _(unset)_                | PostgreSQL URL. Required when `NODE_ENV=production`; unset means memory    |
| `AUTO_MIGRATE`                                      | `true`                   | Apply migrations on startup                                                |
| `PUBLIC_BASE_URL`                                   | `http://localhost:3000`  | Dashboard origin; also the only origin allowed to call the management API  |
| `API_BASE_URL`                                      | `http://localhost:3001`  | Origin used in capture URLs                                                |
| `NEXT_PUBLIC_API_BASE_URL`                          | `http://localhost:3001`  | Where the browser reaches the API (dashboard build-time setting)           |
| `CORS_ALLOWED_ORIGINS`                              | `PUBLIC_BASE_URL` origin | Comma-separated override                                                   |
| `DEFAULT_BIN_TTL_SECONDS`, `MAX_BIN_TTL_SECONDS`    | `86400`, `604800`        | Bin lifetime                                                               |
| `MAX_REQUESTS_PER_BIN`, `MAX_BIN_BYTES`             | `100`, `10485760`        | Retention per bin; oldest requests are dropped first                       |
| `MAX_REQUEST_BODY_BYTES`                            | `1048576`                | Larger bodies get `413` and are not stored                                 |
| `MAX_HEADER_BYTES`, `MAX_HEADER_COUNT`              | `16384`, `100`           | Header limits (`431`)                                                      |
| `RATE_LIMIT_*`                                      | see `.env.example`       | Per-bin, per-IP, bin-creation and management limits; `429` + `Retry-After` |
| `TRUST_PROXY`                                       | `false`                  | Trust `X-Forwarded-For` (only behind a proxy you control)                  |
| `CLEANUP_INTERVAL_SECONDS`, `SSE_HEARTBEAT_SECONDS` | `300`, `20`              | Retention job and realtime keep-alive                                      |

## API

Two surfaces: a public capture endpoint (`ANY /b/:binId`) and a management API (`/api/v1/...`, bearer token) for creating, reading, clearing and deleting bins, plus a Server-Sent Events stream.

- Short guide: [`docs/api.md`](docs/api.md)
- Full contract: [`docs/openapi.yaml`](docs/openapi.yaml) (kept in sync with the routes by a test)
- Design notes: [`docs/architecture.md`](docs/architecture.md)
- Sample payloads and a script that sends different kinds of requests: [`examples/`](examples)

## Security and privacy

- Captured requests can contain secrets and personal data. Bins and their requests are deleted when the bin expires or is deleted; the retention period is shown in the dashboard. If you self-host, you control retention and access.
- Bin ids and management tokens come from a CSPRNG. Tokens are stored only as SHA-256 hashes and compared in constant time. Knowing a capture URL never grants read or delete access. Unknown bins and wrong tokens look identical to the caller.
- The dashboard link contains the management token in the URL fragment (`#token=...`), which browsers do not send to servers or referrers. It is removed from the address bar on load and kept in the browser's `localStorage`. **Anyone with that link can read and delete the bin; treat it like a password.**
- Sensitive headers (`authorization`, `cookie`, API keys, ...) are masked by default in API responses and the dashboard.
- Captured content is rendered as text, never as HTML. The dashboard sends a Content-Security-Policy and framing is denied.
- Logs contain the method and route template only: never URLs, query strings, headers, bodies or tokens.
- There is no request forwarding, replay or URL fetching, so RequestBin cannot be used as an SSRF proxy.
- Limits: body size, header count and size, requests and bytes per bin, rate limits per bin, IP and operation. Rate limits and realtime events are per API instance.
- Report vulnerabilities privately to the maintainer instead of opening a public issue.

## Roadmap

Not in v0.1, and not promised: user accounts and teams, request forwarding/replay, custom domains, multi-instance realtime (a shared event bus) and shared rate limits, exporting requests, signature verification helpers for common providers.

## Contributing

See [`CONTRIBUTING.md`](CONTRIBUTING.md).

## License

[MIT](LICENSE)
