# RequestBin — Product & Engineering Brief

> **Purpose:** Build a modern, open-source HTTP request inspector for developers.
>
> **Working tagline:** *See every request. Debug every webhook.*
>
> **Document status:** MVP implementation brief for Devin  
> **Product priority:** Primary project  
> **Important:** This document is the source of truth for the first implementation. Do not substitute ContractLens or expand the MVP with future-phase features.

---

## 1. Product summary

RequestBin lets a developer create a temporary, unique HTTP endpoint, send requests to it, and inspect exactly what arrived in a web dashboard.

A typical workflow:

1. A developer creates a bin.
2. RequestBin generates a unique URL, for example `https://<host>/b/<bin-id>`.
3. The developer configures a webhook provider or sends a request with `curl`.
4. RequestBin captures the incoming request.
5. The dashboard displays the method, URL, query parameters, headers, body, timestamp, and request metadata.
6. The developer can inspect requests as they arrive and use the captured information to debug an integration.

The core value is speed and clarity: no need to deploy a receiver, inspect server logs, or guess what a third-party service sent.

### Target users

- Backend and full-stack developers.
- Developers integrating payment, commerce, automation, and SaaS webhooks.
- QA and integration engineers.
- Developers testing HTTP clients and webhook handlers.
- Teams debugging callbacks in local or staging environments.

### Product positioning

A focused developer utility: quick to understand, fast to use, easy to self-host, and useful without a complicated setup.

Do not claim feature parity with established hosted products in the first release. The goal is a reliable, polished core that developers can try in seconds.

---

## 2. Product principles

1. **Time to first request should be extremely short.** A user should be able to create a bin and send a request in under a minute.
2. **Captured data must be faithful.** Preserve the raw request body and relevant request metadata; do not silently rewrite payloads.
3. **The interface should make debugging obvious.** Method, status of capture, time, and endpoint should be easy to scan.
4. **Safe by default.** Do not expose captured requests publicly by default. Apply payload limits, retention limits, and abuse controls.
5. **Useful without an account for local/demo usage, if the deployment configuration permits it.** Keep authentication and multi-user accounts out of the initial MVP.
6. **Open-source friendly.** Clear setup instructions, Docker-based local development, tests, and documented API.
7. **Keep the capture path lightweight.** Receiving a request should not depend on expensive dashboard work.

---

## 3. MVP scope

### 3.1 Must ship in v0.1

#### Bin lifecycle
- Create a bin.
- Generate a cryptographically random, unguessable bin identifier.
- Return the unique public capture URL.
- Allow a user to open the bin's dashboard using a separate management identifier or secure access token.
- Delete a bin.
- Set a configurable expiration/TTL for bins; provide a sensible default.
- Display the bin's expiration time in the UI.

#### HTTP capture
- Accept common HTTP methods: `GET`, `POST`, `PUT`, `PATCH`, `DELETE`, `OPTIONS`, and `HEAD`.
- Capture:
  - HTTP method
  - Request path
  - Query parameters
  - Headers
  - Raw body (within configured size limit)
  - Parsed JSON body when valid JSON
  - Content type
  - Received timestamp (UTC)
  - Source IP or a privacy-safe network identifier, subject to deployment configuration
  - User-Agent
- Return a fast, predictable response to the sender.
- Capture requests even when the body is not JSON.
- Handle empty bodies.
- Do not crash on malformed JSON or unusual content types.

#### Request history and inspection
- Show a chronological list of captured requests.
- Update the list in near real time using polling or Server-Sent Events (SSE).
- Open a request detail view.
- Show headers, query parameters, and body in readable sections.
- Offer raw-body view and formatted JSON view when applicable.
- Show a clear empty state with a ready-to-copy endpoint URL.
- Allow clearing a bin's captured request history.

#### Developer experience
- Copy capture URL.
- Provide a `curl` example in the UI.
- Show loading, empty, error, and expired-bin states.
- Include a health endpoint.
- Include API documentation.
- Provide Docker Compose for local development.

### 3.2 Explicitly out of scope for v0.1

Do not implement these unless the user explicitly changes the scope:

- User accounts, OAuth, SSO, organizations, and team permissions.
- Paid plans, billing, quotas by subscription, and payment processing.
- Production-grade multi-tenant SaaS administration.
- Webhook delivery/retry engine.
- Automatic retries, backoff, dead-letter queues, and scheduled delivery.
- Request forwarding/proxying to another destination.
- Custom domains.
- Persistent analytics and advanced dashboards.
- GraphQL inspection.
- SDKs for multiple languages.
- Native mobile apps.
- AI summaries or AI-generated debugging suggestions.
- Complex workflow automation.
- A browser extension.
- GitHub App integration.

These may be considered after the core product is working and validated.

---

## 4. Core user journeys

### Journey A — Create a bin and inspect a request

1. User opens the homepage.
2. User clicks **Create a Bin**.
3. Backend creates the bin and returns:
   - Public capture URL
   - Private dashboard access token or management URL
   - Expiration timestamp
4. User copies the capture URL.
5. User sends a request to the URL.
6. The request appears in the dashboard.
7. User opens it and inspects headers, query parameters, and body.

### Journey B — Test a webhook with curl

```bash
curl -X POST "https://example.com/b/REPLACE_WITH_BIN_ID?source=local" \
  -H "Content-Type: application/json" \
  -H "X-Debug-Token: demo-token" \
  -d '{
    "event": "payment.succeeded",
    "id": "evt_123",
    "amount": 4990,
    "currency": "BRL"
  }'
```

Expected behavior:
- Request is captured.
- A successful HTTP response is returned to the sender.
- Dashboard shows method `POST`, query parameter `source=local`, headers, and JSON body.
- User can inspect the exact payload and timestamp.

### Journey C — Inspect a non-JSON request

```bash
curl -X POST "https://example.com/b/REPLACE_WITH_BIN_ID" \
  -H "Content-Type: text/plain" \
  --data-binary "hello from a plain text webhook"
```

Expected behavior:
- Request is captured without JSON parsing errors.
- Raw body is available.
- UI identifies the content type as `text/plain`.

### Journey D — Expired or deleted bin

- A deleted or expired bin must not accept new captures.
- Return a clear HTTP status such as `404` or `410`.
- Dashboard must show an understandable expired/deleted state.
- Do not reveal whether an unrelated bin identifier exists.

---

## 5. Functional requirements

### 5.1 Bin API

Suggested initial API:

| Method | Route | Purpose |
|---|---|---|
| `POST` | `/api/v1/bins` | Create a bin |
| `GET` | `/api/v1/bins/:binId` | Get bin metadata (authorized) |
| `DELETE` | `/api/v1/bins/:binId` | Delete a bin (authorized) |
| `DELETE` | `/api/v1/bins/:binId/requests` | Clear captured requests (authorized) |
| `GET` | `/api/v1/bins/:binId/requests` | List captured requests (authorized) |
| `GET` | `/api/v1/bins/:binId/requests/:requestId` | Get request details (authorized) |
| `GET` | `/health` | Health check |

The exact route names may be adjusted for consistency, but keep the API versioned.

### 5.2 Capture endpoint

Suggested route:

```text
ANY /b/:binId
```

It should accept supported HTTP methods and capture the incoming request. The capture endpoint is public by design, but only the unguessable bin ID should identify the destination.

Do not expose management operations through the public capture URL.

### 5.3 Example: create bin

Request:

```http
POST /api/v1/bins HTTP/1.1
Content-Type: application/json
```

```json
{
  "name": "Payment webhook test",
  "ttlSeconds": 86400
}
```

Example response:

```json
{
  "id": "bin_7xKp9mQ2vR4nT8wZ",
  "captureUrl": "https://example.com/b/bin_7xKp9mQ2vR4nT8wZ",
  "dashboardUrl": "https://example.com/dashboard/bin_7xKp9mQ2vR4nT8wZ",
  "expiresAt": "2026-12-25T18:00:00.000Z"
}
```

Implementation note: do not use the example ID format as a security guarantee. Generate identifiers with a cryptographically secure random source and sufficient entropy. If the dashboard URL contains a secret, it must be treated as a bearer credential and must not be logged or leaked through referrers.

### 5.4 Example: captured request object

```json
{
  "id": "req_01JEXAMPLE",
  "binId": "bin_7xKp9mQ2vR4nT8wZ",
  "method": "POST",
  "path": "/b/bin_7xKp9mQ2vR4nT8wZ",
  "query": {
    "source": ["local"]
  },
  "headers": {
    "content-type": ["application/json"],
    "user-agent": ["curl/8.7.1"],
    "x-debug-token": ["demo-token"]
  },
  "contentType": "application/json",
  "body": {
    "raw": "{\"event\":\"payment.succeeded\",\"id\":\"evt_123\"}",
    "parsed": {
      "event": "payment.succeeded",
      "id": "evt_123"
    },
    "isJson": true,
    "sizeBytes": 48
  },
  "receivedAt": "2026-12-24T18:00:00.000Z",
  "source": {
    "ip": "203.0.113.10"
  }
}
```

This is an illustrative contract, not a requirement to store all fields exactly this way. Preserve repeated headers and repeated query parameters where possible. Avoid flattening data in a way that loses information.

### 5.5 Example: request list response

```json
{
  "items": [
    {
      "id": "req_01JEXAMPLE",
      "method": "POST",
      "contentType": "application/json",
      "sizeBytes": 48,
      "receivedAt": "2026-12-24T18:00:00.000Z"
    }
  ],
  "nextCursor": null
}
```

Use pagination or a bounded history. Do not return unlimited request history in one response.

---

## 6. Suggested architecture

Keep the first version as a modular monolith. Avoid microservices until there is a measured need.

```mermaid
flowchart TD
    A[Webhook sender / curl / API client] --> B[HTTP capture route]
    B --> C[Validation and size limits]
    C --> D[Capture service]
    D --> E[(Database)]
    D --> F[Fast HTTP response]
    G[Web dashboard] --> H[Management API]
    H --> E
    E --> H
    H --> G
    I[TTL cleanup job] --> E
```

### Architectural boundaries

- **Capture route:** receives the request, enforces limits, and delegates capture.
- **Capture service:** normalizes request metadata and persists the event.
- **Bin service:** creates, authorizes, expires, and deletes bins.
- **Request query service:** lists and fetches captured requests.
- **Realtime layer:** notifies dashboard clients of new requests.
- **Persistence layer:** hides database details from business logic.

### Important capture-path behavior

- Do not wait for dashboard clients to acknowledge a new event.
- Persist the request before returning success, unless the implementation deliberately adopts a queue and documents the delivery guarantee.
- Keep capture processing bounded and predictable.
- Do not log full request bodies by default.
- Handle database failures with an explicit server error; do not claim a request was captured when it was not persisted.

---

## 7. Suggested technology baseline

The exact stack was not previously locked. Use this as a practical starting proposal and keep the codebase easy to change.

### Backend
- Node.js LTS
- TypeScript
- Fastify
- Zod for input validation
- PostgreSQL for persistent bin/request storage
- Drizzle ORM or Prisma (choose one; do not use both)
- Vitest for unit and integration tests

### Frontend
- Next.js
- TypeScript
- Tailwind CSS
- A small accessible component system (for example, shadcn/ui)
- TanStack Query or straightforward server/client fetching; avoid unnecessary state libraries

### Realtime
- Start with polling or Server-Sent Events (SSE).
- Prefer SSE for one-way server-to-dashboard updates if implementation remains simple.
- Do not add WebSockets unless a concrete bidirectional requirement appears.

### Infrastructure and quality
- Docker Compose for app + database.
- GitHub Actions for lint, typecheck, tests, and build.
- OpenAPI documentation for the management API.
- Structured application logs with secrets and payloads redacted.

### Dependency policy
- Use maintained, compatible versions at implementation time.
- Pin dependencies through the package manager lockfile.
- Check licenses and avoid unnecessary dependencies.

---

## 8. Data model proposal

A minimal relational model:

### `bins`

| Field | Type | Notes |
|---|---|---|
| `id` | text/uuid | Random, unguessable public capture identifier |
| `name` | text | Optional user label |
| `management_token_hash` | text | Hash of secret used to manage the bin |
| `created_at` | timestamp | UTC |
| `expires_at` | timestamp | UTC |
| `deleted_at` | timestamp nullable | Optional soft-delete marker |

### `captured_requests`

| Field | Type | Notes |
|---|---|---|
| `id` | text/uuid | Unique request ID |
| `bin_id` | text/uuid | Foreign key to bin |
| `method` | text | HTTP method |
| `path` | text | Captured path |
| `query_json` | json/jsonb | Preserve repeated values |
| `headers_json` | json/jsonb | Redact sensitive values in UI/logs as appropriate |
| `content_type` | text nullable | Request content type |
| `body_raw` | text/bytea nullable | Exact body within configured limits |
| `body_parsed_json` | json/jsonb nullable | Parsed only when valid JSON |
| `body_is_json` | boolean | Parsing result |
| `body_size_bytes` | integer | Size in bytes |
| `source_ip` | text nullable | Apply privacy policy |
| `user_agent` | text nullable | Convenience field |
| `received_at` | timestamp | UTC |

Indexes:
- `captured_requests(bin_id, received_at DESC)`
- `bins(expires_at)`

Do not store binary payloads in a way that corrupts their bytes. If supporting binary bodies in v0.1 is too costly, explicitly limit and document supported body handling while preserving safe raw text/binary representation where possible.

---

## 9. Security, privacy, and abuse prevention

This product intentionally exposes public HTTP endpoints. Treat security as a core requirement, not a later polish task.

### Required protections

1. **Unpredictable IDs:** use cryptographically secure random identifiers.
2. **Separate capture and management credentials:** knowing a capture URL must not grant permission to read or delete captured requests.
3. **Payload limits:** configure a maximum body size; reject oversized payloads with `413 Payload Too Large`.
4. **Header limits:** bound header count and total header bytes.
5. **Rate limiting:** apply limits per bin and/or source IP, with configurable thresholds.
6. **Retention:** bins and requests expire; implement cleanup and document defaults.
7. **Sensitive data:** redact or mask common secret headers in the dashboard by default, including `authorization`, `cookie`, `set-cookie`, and common API-key headers. Preserve raw values only if there is a deliberate, clearly communicated product decision and secure access control.
8. **No public listing:** never expose an endpoint to enumerate bins or captured traffic.
9. **CORS:** do not use permissive wildcard CORS for management endpoints with credentials.
10. **Logging:** never log management tokens, cookies, authorization values, or full request bodies by default.
11. **Request smuggling / proxy trust:** rely on the framework's safe HTTP parsing; do not trust forwarded IP headers unless the deployment explicitly configures trusted proxies.
12. **HTML safety:** render captured content as text, never as executable HTML. Escape content and guard against XSS.
13. **Resource limits:** cap requests per bin, total retained bytes, and concurrent work.
14. **Deletion:** deleting a bin must also remove or schedule removal of its captured requests.

### SSRF and forwarding

The MVP does not forward captured requests to arbitrary destinations. Do not add forwarding, URL fetching, or webhook replay in v0.1. This avoids introducing an SSRF surface before it is needed.

### Privacy defaults

- Make retention duration visible.
- Explain that request payloads may contain secrets or personal data.
- Provide deletion controls.
- Avoid collecting more source metadata than needed.
- Document that self-hosted operators control their own retention and access policies.

---

## 10. Dashboard UX and visual direction

The UI should feel like a focused developer tool: clean, fast, information-dense, and trustworthy. Avoid a generic marketing dashboard full of charts.

### Main page

```text
┌─────────────────────────────────────────────────────────────────┐
│ RequestBin                                      Docs   GitHub    │
├─────────────────────────────────────────────────────────────────┤
│                                                                 │
│  Inspect HTTP requests and webhooks in seconds.                 │
│  Create a temporary endpoint. Send a request. See what arrived.│
│                                                                 │
│                 [ Create a Bin ]                                │
│                                                                 │
│  No server setup. No guesswork. Just the request.               │
└─────────────────────────────────────────────────────────────────┘
```

### Bin dashboard

```text
┌─────────────────────────────────────────────────────────────────┐
│ RequestBin / Payment webhook test                 Expires in... │
├─────────────────────────────────────────────────────────────────┤
│ Capture URL                                                      │
│ https://example.com/b/xxxxxxxxxxxxxxxx       [ Copy ]            │
│                                                                 │
│ [ Clear requests ]                                  [ Delete ]  │
├───────────────────────────────┬─────────────────────────────────┤
│ Requests                      │ Request details                 │
│                               │                                 │
│ POST  application/json        │ POST /b/xxxxxxxx                │
│ 18:00:01                      │ Received: 18:00:01 UTC           │
│                               │                                 │
│ GET   text/plain              │ [Headers] [Query] [Body]         │
│ 17:58:43                      │                                 │
│                               │ content-type: application/json  │
│                               │ user-agent: curl/8.7.1           │
│                               │                                 │
│                               │ {                               │
│                               │   "event": "payment.succeeded"  │
│                               │ }                               │
└───────────────────────────────┴─────────────────────────────────┘
```

### UX requirements

- Responsive desktop and mobile layouts.
- Method badges with consistent colors.
- New requests appear without a full page refresh.
- Selected request is visually obvious.
- JSON is formatted and syntax-highlighted if practical.
- Raw body is always accessible when captured.
- Long headers and bodies wrap or scroll safely.
- Copy buttons for URL, headers, and body.
- Empty state explains how to send the first request.
- Expiration and deletion status are visible.
- Avoid rendering request-provided HTML.

### Visual references for implementation

Use these products as category references, not as designs to copy:
- RequestBin / webhook inspection tools: temporary endpoints and request inspection.
- Webhook.site: request timeline and payload inspection.
- Postman: readable request/response data presentation.
- Stripe Dashboard: restrained visual hierarchy and clear event details.

Do not copy logos, proprietary UI assets, or exact layouts. Create an original RequestBin identity.

---

## 11. Example API error contract

Use a consistent error shape:

```json
{
  "error": {
    "code": "PAYLOAD_TOO_LARGE",
    "message": "The request body exceeds the configured size limit."
  }
}
```

Suggested errors:

| HTTP status | Code | Meaning |
|---|---|---|
| `400` | `INVALID_REQUEST` | Invalid management API input |
| `401` | `UNAUTHORIZED` | Missing or invalid management credential |
| `404` | `BIN_NOT_FOUND` | Bin does not exist or is not visible |
| `410` | `BIN_EXPIRED` | Bin expired |
| `413` | `PAYLOAD_TOO_LARGE` | Request exceeds body limit |
| `429` | `RATE_LIMITED` | Rate limit exceeded |
| `500` | `INTERNAL_ERROR` | Unexpected server error |

For public capture routes, avoid error messages that disclose sensitive internal state.

---

## 12. Testing strategy

### Unit tests
- Bin ID generation uses secure randomness and expected length/format.
- TTL calculation and expiration checks.
- Header redaction.
- JSON body detection and parsing.
- Non-JSON body handling.
- Empty body handling.
- Repeated query parameter handling.
- Request normalization.
- Authorization checks for management operations.

### Integration tests
- Create a bin.
- Capture `GET`, `POST`, `PUT`, `PATCH`, and `DELETE`.
- Capture JSON, plain text, form data, and empty bodies.
- Retrieve request history.
- Retrieve request details.
- Clear history.
- Delete bin.
- Reject expired bin.
- Reject oversized body.
- Reject unauthorized management access.
- Enforce rate limits.
- Verify new requests become visible to the dashboard update mechanism.

### Frontend tests / E2E
- Create bin from homepage.
- Copy endpoint URL.
- Send a request and see it appear.
- Open request details.
- Inspect headers, query, and body.
- See empty, loading, error, and expired states.
- Confirm captured HTML is rendered inertly.

### Quality gates
Before merging:
- Formatting/lint passes.
- TypeScript typecheck passes.
- Unit and integration tests pass.
- Production build passes.
- No secrets in source or logs.
- Docker Compose starts successfully from a clean checkout.

---

## 13. Delivery plan

Build in small, verifiable phases. Do not start the next phase until the previous phase has tests and a working demo.

### Phase 1 — Repository and capture engine
- Initialize repository and package scripts.
- Configure TypeScript and lint/format.
- Implement bin ID and management token generation.
- Implement request capture route.
- Implement body/header limits.
- Implement request normalization.
- Add unit and integration tests.
- Add `/health`.

**Acceptance:** a developer can create a bin through the API and send a request that is safely captured.

### Phase 2 — Persistence and management API
- Add PostgreSQL and migrations.
- Implement bin CRUD needed by the MVP.
- Persist captured requests.
- Implement request list/detail endpoints.
- Implement TTL and cleanup.
- Add authorization tests.

**Acceptance:** captured requests survive application restarts and management endpoints are protected.

### Phase 3 — Dashboard
- Build homepage and create-bin flow.
- Build bin dashboard.
- Implement request list and detail panel.
- Add polling or SSE updates.
- Add copy controls, empty states, and expiration display.
- Add responsive behavior and accessibility basics.

**Acceptance:** a user can complete the entire primary journey through the browser.

### Phase 4 — Hardening and release
- Add rate limiting and retention enforcement.
- Verify redaction and XSS protections.
- Add Docker Compose.
- Add GitHub Actions.
- Complete README and API docs.
- Add sample requests and screenshots.
- Run a clean-install test.
- Tag `v0.1.0`.

**Acceptance:** a new developer can clone, configure, run, and test RequestBin using the documentation.

---

## 14. Repository structure proposal

Adapt as needed, but preserve clear boundaries between backend, frontend, and shared types.

```text
requestbin/
├── apps/
│   ├── api/
│   │   ├── src/
│   │   │   ├── modules/
│   │   │   │   ├── bins/
│   │   │   │   ├── capture/
│   │   │   │   └── requests/
│   │   │   ├── plugins/
│   │   │   ├── app.ts
│   │   │   └── server.ts
│   │   └── tests/
│   └── web/
│       ├── app/
│       ├── components/
│       ├── lib/
│       └── tests/
├── packages/
│   └── shared/
│       └── src/
├── docs/
│   ├── architecture.md
│   └── api.md
├── infra/
│   └── docker/
├── .github/
│   └── workflows/
├── docker-compose.yml
├── .env.example
├── package.json
├── pnpm-workspace.yaml
├── README.md
├── CONTRIBUTING.md
└── LICENSE
```

---

## 15. Environment configuration

Provide `.env.example` with documented variables. Suggested names:

```dotenv
NODE_ENV=development
PORT=3001
HOST=0.0.0.0
DATABASE_URL=postgresql://requestbin:requestbin@localhost:5432/requestbin
PUBLIC_BASE_URL=http://localhost:3000
API_BASE_URL=http://localhost:3001
DEFAULT_BIN_TTL_SECONDS=86400
MAX_REQUEST_BODY_BYTES=1048576
MAX_REQUESTS_PER_BIN=100
RATE_LIMIT_WINDOW_SECONDS=60
RATE_LIMIT_MAX_REQUESTS=60
```

These are starting defaults, not immutable product promises. Validate configuration at startup and fail with a clear error if required values are missing or invalid. Never commit real credentials.

---

## 16. README requirements

The public README should include:

1. One-sentence description.
2. Screenshot or short demo GIF once available.
3. Feature list limited to implemented features.
4. Quick start with Docker Compose.
5. Local development instructions.
6. Environment variables.
7. Example `curl` request.
8. API documentation link.
9. Security and privacy notes.
10. Roadmap.
11. Contribution instructions.
12. License.

Do not claim a feature is implemented until it works and has tests.

Suggested GitHub description:

> Open-source HTTP request inspector for debugging webhooks and API integrations.

Suggested topics:

```text
requestbin
webhooks
http
api
debugging
developer-tools
typescript
nodejs
open-source
```

---

## 17. Definition of Done for v0.1

- [ ] A bin can be created.
- [ ] Capture URL is unique and unguessable.
- [ ] Management access is separate from public capture access.
- [ ] Supported HTTP methods can be captured.
- [ ] Headers and query parameters are preserved.
- [ ] JSON and non-JSON bodies are handled.
- [ ] Body size and header limits are enforced.
- [ ] Requests are persisted.
- [ ] Request list and detail APIs work.
- [ ] Dashboard displays new requests.
- [ ] User can clear request history.
- [ ] User can delete a bin.
- [ ] Expired bins stop accepting requests.
- [ ] Retention cleanup works.
- [ ] Sensitive headers are redacted in the UI by default.
- [ ] Captured HTML is never executed.
- [ ] Rate limiting is enabled.
- [ ] Unit and integration tests pass.
- [ ] Docker Compose works from a clean checkout.
- [ ] CI runs lint, typecheck, tests, and build.
- [ ] README and API docs match the actual implementation.

---

## 18. Instructions to Devin

You are implementing **RequestBin**, an open-source HTTP request and webhook inspection tool.

Follow these instructions:

1. Read this entire document before coding.
2. Treat the MVP scope and explicit exclusions as requirements.
3. Do not implement ContractLens or unrelated products.
4. Do not add authentication systems, billing, forwarding, retries, queues, or AI features to v0.1.
5. First inspect the repository and report its current state.
6. Propose a short implementation sequence and identify any blocking ambiguities.
7. Implement Phase 1 first. Do not scaffold every future feature at once.
8. Add tests alongside each feature; do not postpone testing to the end.
9. Prefer simple, maintainable code over premature abstraction.
10. Keep capture and management routes separate.
11. Treat captured request data as untrusted input.
12. Redact secrets in logs and the UI by default.
13. Never claim a feature works unless you have run the relevant tests.
14. After each phase, report:
    - Files created/changed
    - Architecture decisions
    - Commands executed
    - Test/build results
    - Known limitations
    - Next recommended task
15. If you need to deviate from this brief, explain the reason and wait for approval when the deviation changes product scope, security, data handling, or public API contracts.

### First task

Start with **Phase 1 — Repository and capture engine**.

Before implementation, inspect the existing repository. Then implement the smallest end-to-end slice: create a bin, send an HTTP request to its capture URL, and verify that the request is captured in a test. Keep the implementation runnable locally.

---

## 19. Product success signals

Do not define success only as lines of code or number of features.

Early signals to track after release:

- Time from landing on the homepage to first captured request.
- Percentage of users who create a bin and successfully send a request.
- Repeat usage.
- GitHub stars, forks, issues, and external contributions.
- Feedback from developers integrating real webhook providers.
- Installation and self-hosting success.

The first objective is a dependable, demonstrable developer tool. Growth and advanced capabilities come after the core workflow is proven.
