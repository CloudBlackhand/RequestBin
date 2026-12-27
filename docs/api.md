# API

The full contract is in [`openapi.yaml`](./openapi.yaml) (OpenAPI 3). A test keeps it in sync with the routes the server registers. This page is the short, practical version.

## Two kinds of access

| Surface    | Routes                   | Who can call it                                             |
| ---------- | ------------------------ | ----------------------------------------------------------- |
| Capture    | `ANY /b/:binId[/...]`    | Anyone who knows the unguessable bin id                     |
| Management | `/api/v1/...`, `/health` | Callers with the bin's management token (`/health` is open) |

Knowing a capture URL never lets you read or delete what was captured. The management token is returned once, when the bin is created, and only its SHA-256 hash is stored.

## Quick tour

```bash
# 1. Create a bin (the body is optional)
curl -s -X POST localhost:3001/api/v1/bins \
  -H 'content-type: application/json' \
  -d '{"name":"Payment webhook test","ttlSeconds":3600}'

# 2. Send anything to its capture URL
curl -X POST "localhost:3001/b/$BIN_ID?source=local" \
  -H 'content-type: application/json' -d '{"event":"payment.succeeded"}'

# 3. Read it back with the management token
curl -s "localhost:3001/api/v1/bins/$BIN_ID/requests" -H "authorization: Bearer $TOKEN"
curl -s "localhost:3001/api/v1/bins/$BIN_ID/requests/$REQUEST_ID" -H "authorization: Bearer $TOKEN"
```

## Capture behaviour

- Methods: `GET`, `POST`, `PUT`, `PATCH`, `DELETE`, `OPTIONS`, `HEAD`. Sub-paths are captured too (`/b/:binId/hooks/stripe`).
- The default response is `200 {"status":"captured","requestId":"..."}`; see [Custom responses](#custom-responses) to change it. A request is stored before the response is sent; if storage fails the sender gets `500`, never a false success.
- Headers and query parameters keep repeated values in order. Header names are lowercased.
- The body is stored exactly as received. Valid UTF-8 is stored as text; anything else (or text containing NUL bytes, which PostgreSQL cannot store) is stored as base64 with `body.encoding: "base64"`.
- `body.multipart` lists the parts of a `multipart/*` body (name, filename, content type, size, headers and, for text, the value cut at 16384 characters; binary parts have `text: null`). It is computed when a request is read, never stored, so `body.raw` stays the exact bytes. It is `null` for other bodies and for multipart that cannot be parsed. At most 100 parts are listed (`truncated` says when there were more).
- `body.parsed` is filled only when the body is valid JSON and either the content type mentions JSON or the body starts with `{` or `[`.
- Source IP is the socket address. `X-Forwarded-For` is ignored unless `TRUST_PROXY=true`.
- The bin is looked up before the body is read: a request to an unknown (`404`) or expired (`410`) bin is answered at once and, if it announced a body, the connection is closed, so nobody can make the server buffer uploads that will never be stored.
- A sender has `REQUEST_TIMEOUT_SECONDS` (default 60) to deliver a complete request; slower ones get `408` and the connection is closed. The event stream is not affected.
- If the bin expires and is purged while a request is being stored, the sender gets the same `404 BIN_NOT_FOUND` as for an unknown bin, never a `500`.
- Browsers can call capture URLs cross-origin (`Access-Control-Allow-Origin: *`, preflights answered).
- Each bin keeps at most `MAX_REQUESTS_PER_BIN` requests and `MAX_BIN_BYTES` of body data; the oldest are dropped first.

## Custom responses

A bin can answer with a status, headers and body of your choosing, so it can stand in for a real endpoint (for example to test how a sender handles a `500`, a slow reply or a specific body).

```bash
curl -s -X PUT "localhost:3001/api/v1/bins/$BIN_ID/response"   -H "authorization: Bearer $TOKEN" -H 'content-type: application/json'   -d '{"status":202,"headers":{"content-type":"application/json"},"body":"{\"queued\":true}","delayMs":500}'

curl -s -X DELETE "localhost:3001/api/v1/bins/$BIN_ID/response" -H "authorization: Bearer $TOKEN"
```

- `status` is required (200 to 599). `headers` (at most 20), `body` (at most 64 KB, empty for 204 and 304) and `delayMs` (0 to 10000) are optional.
- The request is always stored first. `delayMs` only postpones the reply, and the delay is skipped if the sender hangs up.
- Header names are lowercased. Values are printable ASCII.
- Rejected headers: `set-cookie`, `location`, `content-security-policy`, `strict-transport-security`, `x-content-type-options`, every `access-control-*`, and connection-level headers such as `content-length`, `transfer-encoding` and `connection`.
- Every custom response carries `Content-Security-Policy: sandbox` and `X-Content-Type-Options: nosniff`, so an HTML body is shown but cannot run scripts. Without a `content-type` header the reply is `text/plain; charset=utf-8`.
- `GET /api/v1/bins/:binId` returns the current configuration as `response` (or `null`).

## Redaction

`GET .../requests/:requestId` masks `authorization`, `proxy-authorization`, `cookie`, `set-cookie`, `x-api-key`, `api-key`, `apikey`, `x-auth-token`, `x-access-token`, `x-csrf-token` and `x-xsrf-token` as `[REDACTED]`. Add `?redact=false` to get the original values. Request bodies are never altered.

## Errors

```json
{
  "error": {
    "code": "PAYLOAD_TOO_LARGE",
    "message": "The request body exceeds the configured size limit."
  }
}
```

| Status | Code                                                        | Meaning                                                                |
| ------ | ----------------------------------------------------------- | ---------------------------------------------------------------------- |
| 400    | `INVALID_REQUEST`                                           | Bad input to a management route                                        |
| 401    | `UNAUTHORIZED`                                              | Missing/invalid token, or unknown bin (indistinguishable on purpose)   |
| 401    | `INVALID_CREDENTIALS`                                       | Wrong e-mail or password (accounts only)                               |
| 403    | `FORBIDDEN`                                                 | Your role in the workspace does not allow this                         |
| 404    | `WORKSPACE_NOT_FOUND`, `MEMBER_NOT_FOUND`, `INVITE_INVALID` | No such workspace (or not a member), member or usable invitation       |
| 409    | `LAST_OWNER`, `ALREADY_MEMBER`, `EMAIL_TAKEN`               | A workspace needs an owner / you already belong / e-mail in use        |
| 403    | `REGISTRATION_CLOSED`                                       | The first account already exists (accounts only)                       |
| 404    | `BIN_NOT_FOUND`                                             | Capture to an unknown or deleted bin                                   |
| 404    | `REQUEST_NOT_FOUND`, `NOT_FOUND`                            | No such request / route                                                |
| 410    | `BIN_EXPIRED`, `BIN_DELETED`                                | The bin expired, or was deleted (management routes with a valid token) |
| 413    | `PAYLOAD_TOO_LARGE`                                         | Body above `MAX_REQUEST_BODY_BYTES`; nothing is stored                 |
| 429    | `RATE_LIMITED`                                              | Rate limit hit; see the `Retry-After` header                           |
| 431    | `HEADERS_TOO_LARGE`                                         | Too many or too large headers                                          |
| 500    | `INTERNAL_ERROR`                                            | Unexpected failure                                                     |

## Accounts

Off by default. Set `AUTH_MODE=optional` (or `required`) and the install gains account routes under `/api/v1/auth`; with `off` they answer `404` and nothing else changes. The design is in [ADR 0007](adr/0007-accounts-workspaces-and-roles.md).

| Route                        | What it does                                                                                             |
| ---------------------------- | -------------------------------------------------------------------------------------------------------- |
| `GET /api/v1/auth/config`    | `{ "mode", "registrationOpen" }`, so a client knows what to show                                         |
| `POST /api/v1/auth/register` | Creates the **first** account of an empty install and signs it in. After that: `403 REGISTRATION_CLOSED` |
| `POST /api/v1/auth/login`    | `{ "email", "password" }` gives `{ "token", "expiresAt", "user" }`                                       |
| `GET /api/v1/auth/me`        | The signed-in user                                                                                       |
| `POST /api/v1/auth/logout`   | Ends this session                                                                                        |
| `POST /api/v1/auth/password` | Changes the password; this session stays, all others end                                                 |

Send the token as `Authorization: Bearer rbs_...`. Sessions last `SESSION_TTL_SECONDS` (7 days). Passwords are 10 to 128 characters and stored as scrypt hashes with their parameters (`PASSWORD_SCRYPT_LOG_N`, default 15); a hash made with a lower cost is upgraded on the next sign-in. A wrong password and an unknown e-mail give the same `401 INVALID_CREDENTIALS` and take the same work. Sign-in attempts are limited per address (`RATE_LIMIT_AUTH_MAX`) and per account (`RATE_LIMIT_LOGIN_ACCOUNT_MAX`) in each rate-limit window.

### Workspaces, roles and invitations

A workspace is the unit of isolation: the people in it, and (next) the bins. The first account gets a workspace of its own; anyone signed in can create more. Everyone else joins through an invitation.

| Role     | May                                                                         |
| -------- | --------------------------------------------------------------------------- |
| `viewer` | read the workspace and its member list                                      |
| `member` | everything a viewer can, plus work with bins (next release)                 |
| `admin`  | rename the workspace, invite, change roles and remove members up to `admin` |
| `owner`  | everything, including owners and deleting the workspace                     |

A workspace always has an owner: the last one cannot be demoted, removed or leave (`409 LAST_OWNER`), even when two owners try at once. A stranger and a missing workspace get the same `404 WORKSPACE_NOT_FOUND`; a member below the needed role gets `403 FORBIDDEN`.

An invitation (`POST /api/v1/workspaces/{id}/invites`) returns a `link` and a `token` once; send the link by any channel, no mail server is involved. It works once, expires (7 days by default, 30 at most), can be revoked, and can be locked to an e-mail address. A new person sends the token as `inviteToken` to `POST /api/v1/auth/register`, which creates the account and signs them in; someone who already has an account sends it to `POST /api/v1/invites/accept`. Unknown, used, revoked and expired tokens all answer `404 INVITE_INVALID`.

Workspace routes: `GET/POST /api/v1/workspaces`, `GET/PATCH/DELETE /api/v1/workspaces/{id}`, `/members` and `/members/{userId}`, `/invites` and `/invites/{inviteId}`, plus `POST /api/v1/invites/preview` and `/accept`. The OpenAPI document lists the role each one needs, and a test fails when a route is added without one.

### Bins in a workspace

`POST /api/v1/bins` with `{ "workspaceId": "wsp_..." }` and a session creates the bin inside that workspace (member or higher). **A workspace bin has no management token** (`managementToken` is `null`): access comes from the role, so removing a person removes their access at once, and what they did can be traced. A session opens a workspace bin only; it never opens an anonymous one, and a management token never opens a workspace bin.

| Route family                                | viewer | member and up |
| ------------------------------------------- | ------ | ------------- |
| read the bin, requests, search, live stream | yes    | yes           |
| response, clear, delete                     | `403`  | yes           |

Anyone who is not in the workspace gets the same `401` as for a bin that does not exist. The capture URL stays public. `GET /api/v1/workspaces/{id}/bins` lists a workspace's bins; deleting the workspace removes them and ends their live streams.

With `AUTH_MODE=required`, creating a bin needs a session. The workspace can be left out when the user belongs to exactly one.

### API keys

An API key belongs to a workspace and speaks for it where bins are concerned: it opens the workspace's bins exactly like a person with its role — `viewer` reads, `member` also changes — and it can list the workspace's bins. That is all it can do. Keys are for programs, so they can never carry more than `member`: a leaked key cannot manage people, change settings or mint more keys, and every route for those stays session-only.

```
POST   /api/v1/workspaces/{id}/keys      admin: create, secret shown once in `token` (rbk_...)
GET    /api/v1/workspaces/{id}/keys      admin: list, without secrets, revoked included
DELETE /api/v1/workspaces/{id}/keys/{keyId}   admin: revoke, effective at once
```

A key can live forever or expire (`ttlSeconds`, at most 365 days). Revoking works on the very next call; the record stays in the list, marked. Deleting the workspace kills its keys; removing the person who created one does not — only their name is forgotten. In the CLI a key goes anywhere a token goes: `requestbin listen <bin> --token rbk_...`.

## Rate limits

Fixed windows of `RATE_LIMIT_WINDOW_SECONDS` (default 60), counted in memory per API instance:

| Scope                      | Default | Variable                       |
| -------------------------- | ------- | ------------------------------ |
| Captures per bin           | 60      | `RATE_LIMIT_MAX_REQUESTS`      |
| Captures per source IP     | 300     | `RATE_LIMIT_IP_MAX_REQUESTS`   |
| Bin creation per source IP | 20      | `RATE_LIMIT_BIN_CREATE_MAX`    |
| Management calls per IP    | 600     | `RATE_LIMIT_MANAGEMENT_MAX`    |
| Sign-in and sign-up per IP | 20      | `RATE_LIMIT_AUTH_MAX`          |
| Sign-in per account        | 10      | `RATE_LIMIT_LOGIN_ACCOUNT_MAX` |

`/health` is never limited. Set `RATE_LIMIT_ENABLED=false` to turn limiting off. Behind a reverse proxy, set `TRUST_PROXY=true` so limits apply per client, not per proxy. Do the opposite when the API is reachable directly: with `TRUST_PROXY=true`, any client can forge `X-Forwarded-For` and sidestep the per-IP limits, and with `false` behind a proxy every visitor shares the proxy's limit.

## Realtime

`GET /api/v1/bins/:binId/events` is a Server-Sent Events stream: `ready`, `request` (a request summary), `cleared`, `deleted`, `expired`. `ready` carries `{ "binId", "heartbeatSeconds" }`; a `: ping` comment follows every `heartbeatSeconds`, so a client can treat three missed beats as a dead connection and reconnect.

A client that stops reading is disconnected once `SSE_MAX_BUFFERED_BYTES` of events are queued for it, and reconnects (and resyncs) like after any other drop. The stream is a live feed, not a log: nothing is replayed after a reconnect. Subscribe first, and when `ready` arrives list the requests (`GET .../requests`) to fill anything captured before the stream opened or while it was down. The dashboard and the CLI do exactly this on every `ready`. Browsers cannot attach an `Authorization` header to `EventSource`, so read it with `fetch`:

```js
const res = await fetch(`${API}/api/v1/bins/${id}/events`, {
  headers: { authorization: `Bearer ${token}` },
});
for await (const chunk of res.body) console.log(new TextDecoder().decode(chunk));
```

Events are published in-process, so the stream only sees requests captured by the same API instance.
