# 0005: The server never fetches arbitrary URLs; replay and forwarding live in the CLI

Status: accepted

## Context

Request replay and webhook forwarding are high-value debugging features, and both mean "fetch a
URL on the user's behalf". Done on the server, that is a textbook SSRF surface: the service
becomes a confused deputy that can reach internal networks, cloud metadata endpoints and anything
the host can see. Mitigations (allow-lists, IP resolution checks, redirect pinning) are possible
but never complete, and the failure mode is severe.

## Decision

The API never initiates outbound HTTP requests to user-controlled destinations. Replay and
forwarding exist only in the CLI, which runs on the user's own machine with the user's own
network access — requests are sent from there, never from the server. The CLI still guards
against accidents: it refuses targets that point back at the bin's own capture URL, marks every
replay with an `x-requestbin-replay` header, and never follows redirects silently.

## Consequences

- The server's SSRF surface is zero by construction, not by mitigation.
- Self-hosted instances behind a firewall cannot be turned into internal network scanners.
- Forwarding to `localhost` works naturally — which is the most common debugging target — because
  the CLI shares the user's network position.
- The cost: forwarding requires a machine running the CLI, so there is no always-on server-side
  forwarding. If that ever becomes a requirement, it needs a dedicated service with its own
  threat model, not a feature bolted onto the capture API.
