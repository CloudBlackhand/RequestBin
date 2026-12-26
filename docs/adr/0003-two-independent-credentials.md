# 0003: Capture and management use two independent credentials

Status: accepted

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
- Rotating or revoking a management token means deleting the bin; there is no account system to
  hang finer-grained recovery on, and none is planned for this scope.
