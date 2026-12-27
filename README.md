<div align="center">

<img src="docs/assets/banner.svg" alt="RequestBin: see exactly what your webhook sent" width="100%" />

<br />

**Your local-first webhook development environment.**
Create a temporary endpoint, point anything at it, watch the requests arrive live, compare two deliveries, and replay one against your own app.

<br />

[![License: MIT](https://img.shields.io/badge/license-MIT-2dd4bf?style=flat-square)](LICENSE)
[![Node](https://img.shields.io/badge/node-%E2%89%A522-0d7c6e?style=flat-square)](#local-development)
[![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178c6?style=flat-square)](#tech-stack)
[![PostgreSQL](https://img.shields.io/badge/PostgreSQL-ready-336791?style=flat-square)](#tech-stack)
[![Self-hostable](https://img.shields.io/badge/self--hostable-docker%20compose-0b1220?style=flat-square)](#quick-start)
[![CI](https://img.shields.io/github/actions/workflow/status/CloudBlackhand/RequestBin/ci.yml?branch=main&style=flat-square&label=CI)](https://github.com/CloudBlackhand/RequestBin/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/CloudBlackhand/RequestBin?style=flat-square&color=fbbf24)](https://github.com/CloudBlackhand/RequestBin/releases)

[Quick start](#quick-start) ·
[How it works](#how-it-works) ·
[Command line](#command-line) ·
[Recipes](#recipes) ·
[API](#api-at-a-glance) ·
[Security](#security-and-privacy) ·
[Configuration](#configuration) ·
[Architecture](#architecture)

</div>

<br />

<p align="center">
  <img src="docs/screenshots/demo.gif" alt="Demo: create a bin, receive a Stripe webhook live, compare two deliveries, edit a request and copy it as curl" width="100%" />
</p>

## Try it

```bash
git clone https://github.com/CloudBlackhand/RequestBin.git requestbin && cd requestbin
docker compose up --build        # dashboard on :3000, API and capture URLs on :3001
```

Open <http://localhost:3000>, click **Create a bin**, then send it something:

```bash
curl -X POST "<your capture URL>/hello?from=readme" -H 'content-type: application/json' -d '{"it":"works"}'
```

No Docker? `pnpm install && pnpm dev` runs the same thing with an in-memory store. See [Quick start](#quick-start) for prebuilt images and configuration.

## Why

Debugging a webhook usually means guessing: _Did Stripe actually call me? What was in that header? Why does my signature check fail?_ You need somewhere public that accepts anything and shows you, byte for byte, what arrived.

RequestBin is that place, and it is small enough to read in an afternoon.

- **Faithful.** Repeated headers and query parameters are kept in order. The body is stored byte-exact; valid JSON is parsed _in addition to_ the raw text, never instead of it.
- **Live.** Requests appear the moment they land, over Server-Sent Events. No refresh button.
- **Safe by default.** Two independent credentials, masked secrets, captured content shown as text and never executed, hard limits everywhere.
- **Yours.** `docker compose up` and it runs on your own machine or server. MIT licensed, no accounts, no telemetry.

## How it works

<p align="center">
  <img src="docs/assets/how-it-works.svg" alt="Three steps: create a bin, send anything to its capture URL, inspect it live" width="100%" />
</p>

1. **Create a bin.** You get a capture URL (`/b/<binId>`) and a management token. The token is shown once.
2. **Send anything to the capture URL.** Any of `GET POST PUT PATCH DELETE OPTIONS HEAD`, any sub-path, any content type. The sender gets `200` only after the request is stored.
3. **Inspect it.** Open the dashboard link. Requests stream in; click one for query, headers and body.

## Features

| Area             | What you get                                                                                                                                                                                                                                                                                                                |
| ---------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Capture**      | All 7 methods on `/b/:binId` and any sub-path. Binary bodies kept exactly (base64 when not UTF-8). CORS enabled on capture URLs so browsers can call them.                                                                                                                                                                  |
| **Inspection**   | Method, path, query, headers, content type, size, source IP, timestamp. Body as **Pretty** (highlighted JSON), **Form** (decoded urlencoded), **Parts** (multipart uploads, field by field) or **Raw**.                                                                                                                     |
| **Realtime**     | SSE stream with automatic reconnect. **Pause** buffers new arrivals and tells you how many are waiting.                                                                                                                                                                                                                     |
| **Workflow**     | Search by method, path, headers or body text, group by day, copy the URL, a ready-made `curl`, headers or body, any captured request as a `curl` command to replay it yourself, edit one and copy it as `curl`, or export one request or the whole bin as JSON or HAR. Clear history or delete the bin (with confirmation). |
| **Compare**      | Pick two requests and see what changed: summary, query, headers and body (JSON by path, text by line, multipart by part). Redacted values stay marked until revealed.                                                                                                                                                       |
| **Command line** | `requestbin listen --forward` delivers each request to your local app as it arrives; `inspect`, `replay` and `export` work from the terminal too. Nothing is sent from the server, so `localhost` targets work. See [Command line](#command-line).                                                                          |
| **Mock replies** | Make a bin answer with any status, headers, body and delay (up to 10 s) from the dashboard or the API. Replies are sandboxed, so an HTML body cannot run scripts.                                                                                                                                                           |
| **Lifecycle**    | TTL from 1 minute to 7 days (default 24 h). Expiry shown in the dashboard. Expired and deleted bins stop accepting requests and are purged by a background job.                                                                                                                                                             |
| **Safety**       | Sensitive headers masked until you reveal them. Content rendered as text only, behind a CSP. Rate limits, body/header/count/bytes limits. Secrets never logged.                                                                                                                                                             |
| **Self-hosting** | PostgreSQL with auto-applied migrations (or in-memory for a quick try). Docker Compose. OpenAPI document kept in sync with the routes by a test.                                                                                                                                                                            |
| **Teams**        | Optional accounts and workspaces: invite-by-link, roles (viewer to owner), API keys for automation, an audit log, per-workspace retention, and read-only share links for people outside. Off by default — see [Running for a team](docs/team.md).                                                                           |
| **Dashboard UX** | Light and dark themes, responsive layout (list first on phones), empty, loading, error, expired, deleted and no-access states, recent bins on the home page.                                                                                                                                                                |

<details open>
<summary><b>Screenshots</b> (dark theme, comparing two requests, home page)</summary>

<br />

![Dashboard, light theme](docs/screenshots/dashboard.png)

![Comparing two deliveries of the same webhook](docs/screenshots/compare.png)

![Dashboard, dark theme](docs/screenshots/dashboard-dark.png)

![Home page](docs/screenshots/home.png)

</details>

## Quick start

### Docker Compose

```bash
git clone https://github.com/CloudBlackhand/RequestBin.git requestbin && cd requestbin
docker compose up --build
```

| What                 | Where                          |
| -------------------- | ------------------------------ |
| Dashboard            | <http://localhost:3000>        |
| API and capture URLs | <http://localhost:3001>        |
| Health check         | <http://localhost:3001/health> |

Open the dashboard, click **Create a bin**, and send something to the URL it shows.

> Serving it from another host? Set `PUBLIC_BASE_URL`, `API_BASE_URL` and `POSTGRES_PASSWORD` (see [`.env.example`](.env.example)). The dashboard's API URL is baked in at build time, so rebuild after changing it.

### Prebuilt images

Every release publishes multi-arch images to GHCR — no clone needed, just this `compose.yml`:

```yaml
services:
  db:
    image: postgres:17-alpine
    restart: unless-stopped
    environment:
      POSTGRES_USER: requestbin
      POSTGRES_PASSWORD: change-me
      POSTGRES_DB: requestbin
    volumes:
      - db-data:/var/lib/postgresql/data
    healthcheck:
      test: ['CMD-SHELL', 'pg_isready -U requestbin -d requestbin']
      interval: 5s
      retries: 10

  api:
    image: ghcr.io/cloudblackhand/requestbin-api:latest
    restart: unless-stopped
    depends_on:
      db:
        condition: service_healthy
    environment:
      NODE_ENV: production
      DATABASE_URL: postgresql://requestbin:change-me@db:5432/requestbin
    ports:
      - '3001:3001'

  web:
    image: ghcr.io/cloudblackhand/requestbin-web:latest
    restart: unless-stopped
    depends_on:
      api:
        condition: service_healthy
    ports:
      - '3000:3000'

volumes:
  db-data:
```

These images assume the API is reachable at `http://localhost:3001` from the browser (the URL is
baked into the dashboard at build time); for a different public URL, build from source with the
`NEXT_PUBLIC_API_BASE_URL` build argument.

### Local development

Needs Node.js 22+ and pnpm (`corepack enable` picks up the pinned version). No database required: without `DATABASE_URL` the API keeps data in memory.

```bash
pnpm install
cp .env.example .env     # optional, every value has a default
pnpm dev                 # API on :3001, dashboard on :3000
```

To use PostgreSQL, uncomment `DATABASE_URL` in `.env`. Migrations are applied on startup, or run `pnpm --filter @requestbin/api db:migrate`.

## The API in 60 seconds

```bash
# 1. Create a bin (no dashboard needed)
curl -s -X POST localhost:3001/api/v1/bins \
  -H 'content-type: application/json' \
  -d '{"name":"Payment webhook test","ttlSeconds":3600}'
```

```jsonc
{
  "id": "bin_o6pGwC5TEy88hYdGKDfpBewjggvk3z2m",
  "name": "Payment webhook test",
  "captureUrl": "http://localhost:3001/b/bin_o6pGwC5TEy88hYdGKDfpBewjggvk3z2m",
  "dashboardUrl": "http://localhost:3000/dashboard/bin_o6pG…#token=mgt_Hqze3tQw…",
  "managementToken": "mgt_Hqze3tQwcMuzBXJ4wIjG-aIXfoh1U9iZn6c6pgVy8v0", // shown once
  "createdAt": "2026-12-25T16:34:26.199Z",
  "expiresAt": "2026-12-25T17:34:26.199Z",
}
```

```bash
# 2. Send anything to the capture URL
curl -X POST "$CAPTURE_URL/webhooks/stripe?source=local&tag=a&tag=b" \
  -H 'content-type: application/json' \
  -H 'authorization: Bearer sk_test_secret' \
  -d '{"event":"payment.succeeded","id":"evt_123","amount":4990,"currency":"BRL"}'
# {"status":"captured","requestId":"req_0my37wma700006ecc6a0b07"}

# 3. Open dashboardUrl in a browser, or read it back over the API
curl -s "localhost:3001/api/v1/bins/$BIN_ID/requests/$REQUEST_ID" \
  -H "authorization: Bearer $TOKEN"
```

```jsonc
{
  "id": "req_0my37wma700006ecc6a0b07",
  "method": "POST",
  "path": "/b/bin_o6pG…/webhooks/stripe",
  "query": { "source": ["local"], "tag": ["a", "b"] }, // repeated values preserved
  "headers": {
    "content-type": ["application/json"],
    "authorization": ["[REDACTED]"], // add ?redact=false for the real value
  },
  "headersRedacted": true,
  "body": {
    "raw": "{\"event\":\"payment.succeeded\", …}", // exactly what was sent
    "encoding": "utf8",
    "parsed": { "event": "payment.succeeded", "id": "evt_123" }, // present because it is valid JSON
    "isJson": true,
    "sizeBytes": 75,
  },
  "source": { "ip": "127.0.0.1" },
  "receivedAt": "2026-12-25T16:41:27.247Z",
}
```

Want a fuller tour? [`examples/send.sh`](examples/send.sh) sends JSON, text, form, empty and hostile-HTML requests so you can see how each is displayed:

```bash
examples/send.sh http://localhost:3001/b/<BIN_ID>
```

## Command line

Create bins, tail requests and replay them to your own app without leaving the terminal. Everything is sent from your machine, so `localhost` targets work.

```bash
pnpm --filter @requestbin/cli build
requestbin create --name stripe
requestbin listen --forward http://localhost:3000/webhooks
requestbin replay latest --to http://localhost:3000/webhooks
```

Credentials are never forwarded unless you ask. See [docs/cli.md](docs/cli.md) for every command and the safety rules.

## Recipes

<details>
<summary><b>Receive a real webhook from a service</b> (GitHub, Stripe, Shopify, ...)</summary>

<br />

Paste the capture URL where the service asks for a webhook URL. The service must be able to reach it, so use a public host (or a tunnel such as `cloudflared tunnel` or `ngrok` when running locally) and set `API_BASE_URL` to that public address so the URLs the API returns are correct.

- **GitHub:** repository _Settings → Webhooks → Add webhook_, Payload URL = capture URL, content type `application/json`.
- **Stripe:** _Developers → Webhooks → Add endpoint_, or locally `stripe listen --forward-to <capture-url>`.

You will see the provider's signature header (for example `x-hub-signature-256` or `stripe-signature`) next to the exact raw body that was signed, which is what you need to debug a failing signature check.

</details>

<details>
<summary><b>Call it from Node.js, Python or the browser</b></summary>

<br />

```js
// Node 18+ / browser
await fetch(captureUrl, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ hello: 'world' }),
});
```

```python
import requests
requests.post(capture_url, json={"hello": "world"}, params={"source": "script"})
```

Browsers can call capture URLs cross-origin (`Access-Control-Allow-Origin: *`, preflights answered).

</details>

<details>
<summary><b>Wait for a webhook inside an integration test</b></summary>

<br />

[`examples/wait-for-request.mjs`](examples/wait-for-request.mjs) creates a bin, prints its URL, waits for the first request, prints it and deletes the bin. The same flow in a few lines:

```js
const bin = await (await fetch(`${api}/api/v1/bins`, { method: 'POST' })).json();
// ... make the system under test call bin.captureUrl ...
const auth = { authorization: `Bearer ${bin.managementToken}` };
const { items } = await (
  await fetch(`${api}/api/v1/bins/${bin.id}/requests`, { headers: auth })
).json();
```

```bash
node examples/wait-for-request.mjs http://127.0.0.1:3001 30
# Send a request to: http://localhost:3001/b/bin_JmaiznML...
# { "method": "POST", "query": { "x": ["1"] }, "body": { "hello": "world" } }
```

</details>

<details>
<summary><b>Follow a bin from the terminal</b> (SSE)</summary>

<br />

```bash
curl -N "localhost:3001/api/v1/bins/$BIN_ID/events" -H "authorization: Bearer $TOKEN"
```

```text
retry: 3000

event: ready
data: {"binId":"bin_o6pG…"}

event: request
data: {"id":"req_0my37wma7…","method":"POST", …}
```

Events: `ready`, `request`, `cleared`, `deleted`, `expired`. The token travels in a header, never in the URL.

</details>

<details>
<summary><b>Test how your app handles hostile content</b></summary>

<br />

Send [`examples/inert-html.txt`](examples/inert-html.txt) (script tags, event handlers) and watch the dashboard show it as inert text. This is covered by unit and browser tests too.

</details>

## API at a glance

Two surfaces: a public **capture** endpoint and a **management** API that needs the bin's bearer token.

| Method           | Route                              | Auth  | Purpose                                         |
| ---------------- | ---------------------------------- | ----- | ----------------------------------------------- |
| `ANY`            | `/b/:binId` and `/b/:binId/*`      | none  | Capture a request (returns `200 captured`)      |
| `POST`           | `/api/v1/bins`                     | none  | Create a bin (optional `name`, `ttlSeconds`)    |
| `GET` / `DELETE` | `/api/v1/bins/:binId`              | token | Bin metadata and request count / delete the bin |
| `GET` / `DELETE` | `/api/v1/bins/:binId/requests`     | token | List (cursor pagination) / clear history        |
| `PUT` / `DELETE` | `/api/v1/bins/:binId/response`     | token | Set / reset the custom capture response         |
| `GET`            | `/api/v1/bins/:binId/search`       | token | Text search in headers, bodies, query (`?q=`)   |
| `GET`            | `/api/v1/bins/:binId/requests/:id` | token | Full detail (`?redact=false` for real headers)  |
| `GET`            | `/api/v1/bins/:binId/events`       | token | Server-Sent Events stream                       |
| `GET`            | `/health`                          | none  | Liveness                                        |

Errors always look like `{"error":{"code":"...","message":"..."}}`. Rate limiting answers `429 RATE_LIMITED` with `Retry-After`.

- Short guide: [`docs/api.md`](docs/api.md)
- Full contract: [`docs/openapi.yaml`](docs/openapi.yaml) (a test fails if a route is missing from it)

## Architecture

<p align="center">
  <img src="docs/assets/architecture.svg" alt="Architecture: sender to capture route, limits, capture service, BinStore on PostgreSQL, event bus to SSE to dashboard, management API, retention job" width="100%" />
</p>

A small modular monolith: one API process, one PostgreSQL database, one Next.js dashboard.

- **The capture path stays short:** rate-limit check, read the body as raw bytes, normalise, one transactional write, a fire-and-forget event, response. Nothing waits on dashboard clients.
- **Storage sits behind an interface** (`BinStore`) with an in-memory and a PostgreSQL implementation that pass the same contract test suite.
- **Request ids sort by arrival time**, so pagination uses the id as a cursor that stays stable while new requests land.
- **Retention is layered:** bin TTL, a maximum number of requests per bin and a maximum of stored body bytes per bin (oldest dropped first), plus a job that purges expired bins.

More detail and the reasoning behind each decision: [`docs/architecture.md`](docs/architecture.md).

### Tech stack

| Layer     | Choice                                                       |
| --------- | ------------------------------------------------------------ |
| API       | Node.js 22, TypeScript, Fastify 5, Zod                       |
| Database  | PostgreSQL, Drizzle ORM and SQL migrations (PGlite in tests) |
| Dashboard | Next.js (App Router), React, Tailwind CSS                    |
| Realtime  | Server-Sent Events                                           |
| Quality   | Vitest, Playwright, ESLint, Prettier, GitHub Actions         |
| Packaging | pnpm monorepo, multi-stage Dockerfile, Docker Compose        |

### Repository layout

```text
apps/api            Fastify API: bins, capture, requests, realtime, storage, db
apps/web            Next.js dashboard
packages/shared     API types, header redaction, input schemas, SSE parser
packages/cli        The `requestbin` command line tool
docs/               API guide, OpenAPI document, architecture notes, ADRs, benchmarks, assets
examples/           Sample payloads and scripts
infra/docker/       Dockerfile (api and web targets)
```

## Security and privacy

<p align="center">
  <img src="docs/assets/two-keys.svg" alt="The capture URL can only write; the dashboard link, which carries the management token, can read and delete" width="100%" />
</p>

- **Captured requests can contain secrets and personal data.** Bins and their requests are deleted when the bin expires or is deleted, and the retention period is visible in the dashboard. If you self-host, you control retention and access.
- **Two independent credentials.** The bin id (write) and the management token (read/delete) come from a CSPRNG. Tokens are stored only as SHA-256 hashes and compared in constant time. Unknown bins and wrong tokens are indistinguishable, so ids cannot be probed.
- **The dashboard link is a password.** It carries the token in the URL fragment (`#token=...`), which browsers never send to servers or referrers. It is removed from the address bar on load and kept in the browser's `localStorage`.
- **Sensitive headers are masked** (`authorization`, `cookie`, API keys, CSRF tokens, ...) in API responses and the dashboard until you ask to reveal them.
- **Inert rendering.** Captured data reaches the DOM only as text. The dashboard sends a Content-Security-Policy and denies framing.
- **Quiet logs.** Request logs hold the method and route template only: never URLs, query strings, headers, bodies or tokens. A test enforces it.
- **No SSRF surface.** The server never fetches a URL on anyone's behalf. Replay and forwarding live in the CLI and run on the user's own machine.
- **Limits everywhere.** Body size (`413`), header count and size (`431`), requests and bytes per bin, and rate limits per bin, IP and operation (`429`).

Report vulnerabilities privately through a [security advisory](https://github.com/CloudBlackhand/RequestBin/security/advisories/new) — never in a public issue. See [SECURITY.md](SECURITY.md).

## Configuration

Everything is an environment variable, validated at startup. The API refuses to start with a clear message if a value is invalid, and `DATABASE_URL` is required when `NODE_ENV=production`.

<details>
<summary><b>Full variable reference</b></summary>

<br />

| Variable                                            | Default                  | Purpose                                                                                                                                                                       |
| --------------------------------------------------- | ------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `PORT`, `HOST`                                      | `3001`, `0.0.0.0`        | API listen address                                                                                                                                                            |
| `DATABASE_URL`                                      | _(unset)_                | PostgreSQL URL. Required when `NODE_ENV=production`; unset means memory                                                                                                       |
| `AUTO_MIGRATE`                                      | `true`                   | Apply migrations on startup                                                                                                                                                   |
| `PUBLIC_BASE_URL`                                   | `http://localhost:3000`  | Dashboard origin; also the only origin allowed to call the management API                                                                                                     |
| `API_BASE_URL`                                      | `http://localhost:3001`  | Origin used in capture URLs                                                                                                                                                   |
| `NEXT_PUBLIC_API_BASE_URL`                          | `http://localhost:3001`  | Where the browser reaches the API (dashboard build-time setting)                                                                                                              |
| `CORS_ALLOWED_ORIGINS`                              | `PUBLIC_BASE_URL` origin | Comma-separated origins (`scheme://host[:port]`, no path); a bad value stops startup                                                                                          |
| `DEFAULT_BIN_TTL_SECONDS`, `MAX_BIN_TTL_SECONDS`    | `86400`, `604800`        | Bin lifetime                                                                                                                                                                  |
| `MAX_REQUESTS_PER_BIN`, `MAX_BIN_BYTES`             | `100`, `10485760`        | Retention per bin; oldest requests are dropped first                                                                                                                          |
| `MAX_REQUEST_BODY_BYTES`                            | `1048576`                | Larger bodies get `413` and are not stored                                                                                                                                    |
| `REQUEST_TIMEOUT_SECONDS`                           | `60`                     | Time a sender has to deliver a complete request (`408` after that)                                                                                                            |
| `MAX_HEADER_BYTES`, `MAX_HEADER_COUNT`              | `16384`, `100`           | Header limits (`431`)                                                                                                                                                         |
| `RATE_LIMIT_*`                                      | see `.env.example`       | Per-bin, per-IP, bin-creation and management limits; `429` + `Retry-After`                                                                                                    |
| `TRUST_PROXY`                                       | `false`                  | Trust `X-Forwarded-For` (only behind a proxy you control)                                                                                                                     |
| `EVENT_BUS`                                         | `auto`                   | `auto` links instances through PostgreSQL when there is one, `memory` keeps events in-process                                                                                 |
| `AUTH_MODE`                                         | `off`                    | `off`: no accounts, as before. `optional`: accounts and workspaces next to anonymous bins. `required`: only signed-in people create bins (needs `DATABASE_URL` in production) |
| `SESSION_TTL_SECONDS`, `PASSWORD_SCRYPT_LOG_N`      | `604800`, `15`           | Sign-in lifetime and password hashing cost (accounts only)                                                                                                                    |
| `SSE_MAX_BUFFERED_BYTES`                            | `1048576`                | A live-stream client that stops reading is dropped past this backlog                                                                                                          |
| `CLEANUP_INTERVAL_SECONDS`, `SSE_HEARTBEAT_SECONDS` | `300`, `20`              | Retention job and realtime keep-alive                                                                                                                                         |
| `BIN_TOMBSTONE_SECONDS`                             | `86400`                  | How long expired or deleted bins keep answering `410` before they are purged                                                                                                  |

Default rate limits (fixed 60 s windows, per API instance): 60 captures per bin, 300 captures per IP, 20 bin creations per IP, 600 management calls per IP. `/health` is never limited.

</details>

## Development

```bash
pnpm format:check && pnpm lint && pnpm typecheck && pnpm test && pnpm build
pnpm test:e2e            # Playwright; set PW_CHANNEL=msedge or chrome to use an installed browser,
                         # or run `pnpm --filter @requestbin/web exec playwright install chromium`
```

- `pnpm test` runs the API integration suite twice: against the in-memory store and against a real PostgreSQL engine (PGlite, no Docker needed) using the real migrations. Set `TEST_DATABASE_URL` to run it against a PostgreSQL server too (the database is truncated between tests).
- After editing `apps/api/src/db/schema.ts`, run `pnpm --filter @requestbin/api db:generate`.
- Browser tests cover the main journeys: create a bin, send a webhook and see it live, masked headers, pause and filter, copy, clear and delete, access links, mobile layout, themes, security headers and inert rendering.

## FAQ

<details>
<summary><b>Why do I get <code>401</code> for a bin that does not exist?</b></summary>

On purpose. A wrong token and an unknown bin look the same, so nobody can use the API to discover which bins exist.

</details>

<details>
<summary><b>I lost the management token. Can I recover it?</b></summary>

No. Only its hash is stored. Keep the dashboard link; it contains the token. A bin you can no longer manage simply expires.

</details>

<details>
<summary><b>Can I replay or forward a captured request?</b></summary>

Not from the server, deliberately: that would turn the service into an outbound request proxy. Use the [command line tool](docs/cli.md) (`requestbin replay`, `requestbin listen --forward`), which sends from your own machine, or **Replay** in the dashboard, which lets you edit the method, headers and body and copy the result as a `curl` command.

</details>

<details>
<summary><b>Can I run several API instances?</b></summary>

Yes, as long as they share one PostgreSQL database.

- **Realtime** works across instances: a request captured by one instance reaches dashboards and `requestbin listen` sessions held by any other. Instances tell each other through PostgreSQL `LISTEN/NOTIFY` (one extra connection each). Only a reference travels, so the size of the request does not matter. If that connection is lost, the instance closes its streams and clients reconnect and resynchronise. Set `EVENT_BUS=memory` to turn it off.
- **Migrations** are safe to start together: instances queue on an advisory lock.
- **Rate limits** are counted per instance, so the real ceiling is the configured limit times the number of instances. A shared counter would add a database write to every capture request, flood traffic included, so this is deliberate; set the limits with that in mind.
- **Background cleanup** runs on every instance and is idempotent.
- CI starts two containers on an empty database at the same time and checks all of this against the shipped images (`infra/smoke-multi-instance.sh`).

</details>

<details>
<summary><b>On Windows, a client cannot connect to <code>localhost:3001</code>.</b></summary>

`localhost` can resolve to IPv6 while the API listens on IPv4. Use `127.0.0.1` instead.

</details>

## Roadmap

Not built, and not promised: server-side forwarding, custom domains, shared rate limits across instances, signature-verification helpers for common providers. Accounts and teams exist — see [Running for a team](docs/team.md).

## Contributing

Issues and pull requests are welcome. Start with [`CONTRIBUTING.md`](CONTRIBUTING.md).

## License

[MIT](LICENSE)
