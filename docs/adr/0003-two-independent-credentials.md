# 0003: Capture and management use two independent credentials

Status: accepted. Accounts and workspaces were added later, as an option, by [0007](0007-accounts-workspaces-and-roles.md); the two credentials are unchanged.

## Context

A bin must be writable by anyone who has its capture URL — that is the whole point of pasting it
into a webhook provider — while reading and deleting what was captured must be restricted. One
credential cannot express both, because the capture URL is by design widely shared and often
stored in third-party systems.

## Decision

Two independent random values: the bin id (capture only) and the management token (read, list,
delete). Only the token's SHA-256 hash is stored, and comparison is constant-time. Unknown bins
and wrong tokens take the same code path and return the same error, so ids cannot be probed.

The dashboard link carries the token in the URL fragment (`#token=...`), which browsers never
send to servers or referrers. The page strips it from the address bar on load and keeps it in
`localStorage`.

## Consequences

- Leaking a capture URL does not leak the captured data.
- Leaking the database leaks token hashes, not usable tokens.
- The capture route is public by design and must never grow read or management behavior — this
  constraint is written into `CONTRIBUTING.md`.
- Rotating or revoking a management token means deleting the bin; without accounts there is nothing to
  hang finer-grained recovery on. With `AUTH_MODE` on, a workspace role is another way in (see 0007).
