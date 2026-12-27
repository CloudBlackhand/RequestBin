# Contributing

Thanks for helping. RequestBin is intentionally small; read [`docs/architecture.md`](docs/architecture.md) first.

## Setup

Requires Node.js 22+ and pnpm (the version is pinned in `package.json`; `corepack enable` picks it up).

```bash
pnpm install
pnpm dev            # API on :3001, dashboard on :3000 (in-memory storage unless DATABASE_URL is set)
```

## Before you open a pull request

```bash
pnpm format:check && pnpm lint && pnpm typecheck && pnpm test && pnpm build
pnpm test:e2e       # browser tests; set PW_CHANNEL=msedge or chrome to use an installed browser
```

CI runs the same steps, plus the integration suite against a real PostgreSQL, a Docker Compose smoke test, and a second one that starts two API containers on one database (`infra/smoke-multi-instance.sh`; you can run it yourself against any two instance URLs, it needs `curl` and `jq`).

## Guidelines

- **Test what you change.** Unit tests next to the logic, integration tests through `app.inject`, browser tests for user-visible flows. A bug fix starts with a failing test.
- **Treat captured data as untrusted.** It must reach the UI as text only, and must never appear in logs.
- **Keep capture and management separate.** The capture route is public by design and must not grow read or management behaviour.
- **Database changes** go through a migration: edit `apps/api/src/db/schema.ts`, run `pnpm --filter @requestbin/api db:generate`, and commit the generated SQL.
- **New routes are guarded by default.** Put a route under `/api/v1/bins/:binId` and `route-guards.test.ts` checks that it rejects a missing or wrong token (with the same answer as for an unknown bin) and reports deleted and expired bins. A route anywhere else fails that test until you list it as public on purpose.
- **API changes** must be reflected in `docs/openapi.yaml`; a test fails if the document and the routes drift apart.
- **Scope.** Accounts, billing and server-side forwarding or replay are out of scope. Open an issue before starting anything large.
- **Commits.** Short imperative subject; explain the why in the body when it is not obvious.
