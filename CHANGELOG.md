# Changelog

All notable changes to RequestBin are documented here. The format is based on
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to
[Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [2.0.0] - 2026-12-27

Teams. RequestBin grows from a single-user tool into something a whole team can run: accounts, workspaces, roles, invitations, API keys, an audit log, retention, workspace-wide search and read-only share links. Upgrading is seamless — the default `AUTH_MODE=off` changes nothing, anonymous bins work exactly as before, and every team feature is opt-in.

### Added

- **Team deployment, the team smoke test, and a security review (last part of v2.0)**: [Running RequestBin for a team](docs/team.md) covers modes, invitations, roles, keys, the audit log, retention and share links for operators. Docker Compose passes `AUTH_MODE` through, and a new CI job starts the stack with accounts required and exercises the whole team path against the containers — registration closing behind the first account, session and key access, revocation with immediate effect, invites, and the audit log carrying no secrets. The review found that share tokens traveled in URL paths, where reverse-proxy access logs would keep live read credentials; they now travel as bearer tokens like every other credential, before anyone could depend on the old shape. It also found that joining by registering through an invitation wrote no audit entry; it does now (#57).
- **The team dashboard (seventh part of v2.0)**: sign in, register the first account, accept invitations, manage workspaces — members and roles, API keys, the audit log, retention and deletion — all from the web app. Workspace bins open straight in the dashboard through the sign-in session, with no token in the URL and no access link to leak it; anonymous bins keep working exactly as before. A Share button in the bin header mints read-only links, and `/share` shows what was shared — read-only, credentials always masked. The home page follows the install: anonymous creation where allowed, a sign-in prompt where accounts are required (#57).
- **Workspace-wide search and read-only share links (sixth part of v2.0)**: `GET /api/v1/workspaces/{id}/search` runs the single-bin matcher over every bin of the workspace and says which bin each hit came from. A bin can also be shared read-only with someone outside: `POST /api/v1/bins/{id}/shares` mints a link that expires (seven days by default, thirty at most), can be revoked, is audited in workspace bins, and only ever reads — always with credentials redacted, because you share the shape of a webhook, not your secrets. Anonymous bins can be shared too, so the management token need not leave your hands (#57).
- **Audit log and per-workspace retention (fifth part of v2.0)**: every workspace keeps a log of who did what — sign-ins, invites, member and role changes, key creation and revocation, bin creation, clearing and deletion, retention changes. Entries carry the actor (a person's email or a key's name), never secrets or request bodies, and only admins read them. A workspace can also cap how long it keeps bins and audit entries (`PATCH /api/v1/workspaces/{id}` with `retentionSeconds`); a periodic job deletes what is past the cap, outright (#57).
- **API keys (fourth part of v2.0)**: a workspace admin can create keys that open the workspace's bins like a person with their role — viewer reads, member changes — and nothing else. Keys are shown once, stored hashed, can expire (at most a year) or be revoked with effect on the next call, and die with their workspace. The CLI accepts a key anywhere a token goes. A test walks every bin route against both key roles (#57).
- **Bins in workspaces (third part of v2.0)**: a signed-in member can create a bin in a workspace. It has no management token, so access follows the role (viewers read, members change) and removing a person removes their access. `AUTH_MODE=required` makes creating a bin need an account. A test walks every bin route against every role and against strangers (#57).
- **Workspaces, roles and invitations (second part of v2.0)**: workspaces with `owner`, `admin`, `member` and `viewer` roles, member management, and single-use invitation links (no mail server) that create the account or add an existing one. A workspace always keeps an owner, strangers cannot tell a workspace exists, and a test fails when a route is added without a role (#57).
- **Accounts (first part of v2.0)**: with `AUTH_MODE=optional` or `required`, the first account of an install can sign itself up, and accounts can sign in, out and change their password through `/api/v1/auth/...`. Passwords are scrypt hashes, sessions are opaque tokens stored hashed, sign-in is rate limited per address and per account. The default, `off`, changes nothing. Workspaces, roles and API keys follow (#57).
- **CI smoke test for two API containers** on one PostgreSQL, started together on an empty database: realtime in both directions, shared data, clear and delete announced across instances (#51).
- **Export a whole bin from the dashboard**: an Export button in the bin header saves every request as JSON or HAR, with progress and cancel. Credentials are masked unless you tick the box (#49).
- **Edit and replay from the dashboard**: change the method, headers and body of a captured request, then copy it as a `curl` command. Nothing is sent by the server or the browser, credentials are left out unless you add them, and the bin's own URL is refused. The replay planning moved to the shared package, so the CLI and the dashboard use the same code (#47).
- **Search inside headers and bodies**: the dashboard filter now also finds text in query parameters, header names and values, and text bodies (multipart parts included) through `GET /api/v1/bins/{binId}/search`, and shows where each request matched. Credential header values are never searched (#45).
- **Export requests as JSON or HAR**: `requestbin export` for a whole bin or one request, and JSON/HAR download buttons on a request in the dashboard. Credentials stay redacted unless you ask for them (#43).
- **Several API instances can share one database.** Realtime events now cross instances through PostgreSQL `LISTEN/NOTIFY`, so a request captured on one instance shows up on a dashboard served by another; migrations take an advisory lock, so instances started together no longer fail (five of six did in the test) (#41).
- **Compare two requests** in the dashboard: summary, query parameters, headers and body side by side, with only the differences shown by default (#39).
- **`requestbin replay` prints the whole result**: response headers, a formatted body, a binary and truncation notice, and the real size (#38).

## [0.1.1] - 2026-12-26

The first published release. The `v0.1.0` tag was created prematurely during initial development
and never published — v0.1.1 supersedes it, includes everything catalogued under 0.1.0 below and
adds the work that landed after that tag:

### Added

- **The `requestbin` CLI** — create bins, listen live, inspect and replay requests (#13).
- **Multipart/form-data parsing** with a parts view in the dashboard and in `requestbin inspect` (#15).
- **Per-bin custom capture responses** — status, headers, body and delay, editable in the dashboard (#11).
- **Copy as cURL** in the request detail (#10).
- **Tombstones** for expired and deleted bins: owners keep seeing 410 instead of a bare 404.
- **A gap-free, self-healing live stream**: shared watchdogged SSE reader, heartbeat announced in
  the `ready` event, full resynchronization on reconnect, and server-side eviction of slow consumers (#19, #21).
- **Capture hardening**: stalled senders are cut off on a configurable timeout, bins are looked up
  before the body is read, retention serializes per bin (#20, #21).
- **PostgreSQL hardening**: pool error handling, bounded connection and query times (#20).
- **The repeatable capture/fan-out benchmark** with numbers published in `docs/benchmarks.md` and
  a smoke run enforced in CI (#29, #30).
- **Community health files**: SECURITY.md, CODE_OF_CONDUCT.md, issue and pull request templates,
  and private vulnerability reporting (#31).
- **Architecture decision records** in `docs/adr/` (#32).
- **This changelog** (#33) and the release pipeline below.
- **Published container images**: multi-arch (amd64/arm64) `ghcr.io` images for the API and the
  dashboard, built and pushed on every published release (#34, #35).

## [0.1.0] - 2026-12-26

The first release: a local-first webhook development environment — capture, inspect and replay
HTTP requests, self-hosted in one small monorepo.

### Added

- **Capture endpoints** for every HTTP method. Bodies are stored byte-exact (base64 when not
  valid UTF-8) with parsed views for JSON, form-encoded and multipart bodies; headers, query and
  source metadata are preserved. Payload, header-count and header-size limits are enforced, and
  uploads to unknown or expired bins are rejected before the body is read.
- **Bins** with configurable TTL (24 h default, 7 days max), per-bin custom capture responses
  (status, headers, body, delay), exact per-bin request and byte caps, retention cleanup, and
  tombstones so owners of deleted or expired bins see 410 rather than an indistinguishable error.
- **Realtime dashboard**: live updates over SSE with heartbeat, watchdogged reconnection and full
  resynchronization; light and dark themes, responsive layout, pretty/form/parts/raw body views,
  JSON highlighting, copy as cURL, recent bins.
- **Security by design**: independent capture and management credentials (only the token's hash
  is stored), masked sensitive headers, inert rendering with a Content-Security-Policy, quiet
  request logs that never contain URLs, headers, bodies or tokens, and rate limits per bin, IP
  and operation.
- **Two storage engines** behind one interface: in-memory for zero-infrastructure local use,
  PostgreSQL (with migrations) for self-hosted deployments, both verified by the same contract
  test suite. Per-bin writes serialize on an advisory lock so caps stay exact under concurrency.
- **The `requestbin` CLI**: create bins, listen live with optional forwarding to a local app,
  inspect requests in full, and replay them with edits — from your machine, never from the
  server, so there is no SSRF surface. Credentials are not re-sent unless asked.
- **Operations**: multi-stage Dockerfile with separate api/web targets, Docker Compose quick
  start, every setting an environment variable validated at startup, `/health` for probes.
- **Engineering**: Vitest unit and integration suites (memory, PGlite and real PostgreSQL),
  Playwright browser tests, a repeatable capture/fan-out benchmark with published numbers in
  `docs/benchmarks.md`, OpenAPI documentation enforced by a test, and CI that runs everything
  plus a Docker Compose smoke test on every change.

[unreleased]: https://github.com/CloudBlackhand/RequestBin/compare/v2.0.0...HEAD
[2.0.0]: https://github.com/CloudBlackhand/RequestBin/compare/v0.1.1...v2.0.0
[0.1.1]: https://github.com/CloudBlackhand/RequestBin/compare/v0.1.0...v0.1.1
[0.1.0]: https://github.com/CloudBlackhand/RequestBin/tree/v0.1.0
