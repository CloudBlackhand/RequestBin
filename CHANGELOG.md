# Changelog

All notable changes to RequestBin are documented here. The format is based on
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to
[Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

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

[unreleased]: https://github.com/CloudBlackhand/RequestBin/compare/v0.1.0...HEAD
[0.1.0]: https://github.com/CloudBlackhand/RequestBin/releases/tag/v0.1.0
