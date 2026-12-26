## Summary

<!-- What changed and why, in a few bullet points. Link the issue: Closes #NNN -->

#### Test plan

<!-- Check what applies; a bug fix should start with a failing test -->

- [ ] `pnpm format:check && pnpm lint && pnpm typecheck && pnpm test && pnpm build` pass locally
- [ ] Added or updated tests covering the change
- [ ] `docs/openapi.yaml` updated if the API surface changed
- [ ] Migration committed if the schema changed (`pnpm --filter @requestbin/api db:generate`)
