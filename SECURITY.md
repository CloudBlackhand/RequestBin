# Security policy

## Reporting a vulnerability

Report vulnerabilities privately through GitHub:
[open a security advisory](https://github.com/CloudBlackhand/RequestBin/security/advisories/new).
Please do not open a public issue for a vulnerability.

You can expect an acknowledgement within a few days. RequestBin is maintained by one person,
so fixes take as long as they take — but a report is never ignored, and you will be credited in
the release notes unless you ask not to be.

## Supported versions

Only the latest release and `main` receive fixes. There is no long-term support line; upgrading
is the fix.

## Scope

In scope: the API, the dashboard, the CLI, the Docker images and the capture/realtime paths —
anything that lets someone read, write or delete data they should not, or crash the service.

Out of scope: vulnerabilities in services that send webhooks to a bin, and the operational
security of a self-hosted installation (for example exposing it without TLS or with a guessable
reverse-proxy path).

## What to keep in mind

RequestBin exists to capture HTTP requests, and **captured requests often contain secrets** —
API keys, tokens, personal data. The design mitigations:

- The capture credential (bin id) can only write; reading and deleting need the independent
  management token, of which only a SHA-256 hash is stored.
- Sensitive headers are masked in API responses and in the dashboard until explicitly revealed.
- Captured data reaches the DOM as text only, never as HTML.
- Request logs contain the method and the route template — never URLs, headers, bodies or tokens.

If you find a way around any of that, it is a vulnerability: please report it.
