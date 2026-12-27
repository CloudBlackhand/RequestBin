# Command line

`requestbin` is a small companion for the terminal: create a bin, watch requests arrive, inspect one in full, and send it again to your own app. It has no runtime dependencies and talks to the same API as the dashboard.

```bash
pnpm install
pnpm --filter @requestbin/cli build
pnpm rb --help                      # same as: node packages/cli/dist/cli.js --help
```

Requests are sent **from your machine**, never from the server. That is why `http://localhost:3000` works as a target, and why RequestBin itself still never makes outbound requests.

## Quick tour

```bash
requestbin create --name stripe --ttl 2h      # prints the capture URL, remembers the token
requestbin listen --forward http://localhost:3000/webhooks
#   14:02:11  POST    /stripe  1.2 KB  application/json
#             → POST http://localhost:3000/webhooks/stripe  201 Created 12 ms · 17 B
requestbin requests                           # latest captured requests, with ids
requestbin inspect latest                     # full detail, credentials hidden
requestbin replay latest --to http://localhost:3000/webhooks --method PUT -H "X-Env: staging"
```

## Commands

| Command                          | What it does                                                  |
| -------------------------------- | ------------------------------------------------------------- |
| `create`                         | Creates a bin and stores its management token locally         |
| `listen [bin]`                   | Streams new requests live; `--forward` delivers each to a URL |
| `requests [bin]`                 | Lists the latest requests (`--limit 1-100`)                   |
| `inspect <id\|latest>`           | Prints one request: query, headers, body (multipart by part)  |
| `replay <id\|latest> --to <url>` | Sends a captured request again and prints the response        |
| `export [bin]`                   | Saves requests as JSON or HAR                                 |

Every command that talks to a bin accepts `--bin <id>`, `--token <token>` and `--api <url>`. By default it uses the bin you created last, the saved token, and `REQUESTBIN_API_URL` or `http://localhost:3001`. `REQUESTBIN_TOKEN` also works. Add `--json` for machine-readable output (`listen --json` prints one JSON object per line).

The token can be a management token (`mgt_...`, the kind `requestbin create` saves) or a workspace API key (`rbk_...`). Keys are how CI and automation read and manage workspace bins: create one in the workspace (an admin does), use it as the token, and revoke it when it is no longer needed — a leaked or revoked key stops working at once, and it can never manage people or other keys.

### create

`--name <text>`, `--ttl <30m|2h|1d|seconds>`. Bins are saved in `~/.requestbin/bins.json` (override the folder with `REQUESTBIN_HOME`). The file is created with owner-only permissions because it holds management tokens.

### listen

`requestbin listen [bin] [--forward <url>] [--exact] [--include-sensitive] [--timeout 10s] [--json]`

- Only requests that arrive after you start are shown or forwarded; existing history is left alone.
- The connection reconnects with backoff, and anything captured while it was down is picked up again. It stops on its own when the bin is deleted or expires, and exits with an error on a bad token.
- Deliveries happen one at a time, in arrival order. A failing target never stops the listener.
- With `--forward`, the captured sub-path and query are appended to the URL: a capture at `/b/<id>/stripe?x=1` forwarded to `http://localhost:3000/hooks` goes to `/hooks/stripe?x=1`. Use `--exact` to send to the URL exactly as given.

### replay

`requestbin replay <id|latest> --to <url> [--exact] [--method M] [-H "Name: value"]... [--data text] [--include-sensitive] [--timeout 10s] [--fail] [--json]`

- Without overrides it sends the original method, headers and body (binary bodies byte for byte).
- `-H` replaces a header, `--data` replaces the body, `--method` changes the method. GET and HEAD never carry a body.
- Prints the target, then the result in its own section: status and duration, the response headers, and the response body. JSON bodies are pretty-printed, binary bodies are labelled instead of printed, and a body cut off at the 64 KB cap says so. The exit code is 0 for any HTTP response and 1 when the target cannot be reached or times out. Add `--fail` to also exit 1 on status 400 and above.

### export

`requestbin export [bin] [--format json|har] [--request <id|latest>] [--reveal] [-o file]`

- Exports the whole bin, oldest request first, or one request with `--request`. Output goes to stdout, or to a file with `-o`.
- `json` is a self-describing document (`format`, `version`, `exportedAt`, the requests as `inspect --json` shows them). `har` is HAR 1.2, which browser devtools, Postman and Insomnia import. A captured request has no response of its own, so each HAR entry has status 0 and no content. Binary bodies are kept as base64, marked in `postData.comment`.
- Credential headers are redacted unless you pass `--reveal`. A file written with `--reveal` is created owner-only.

## Safety rules

- **Credentials are not sent by default.** `authorization`, `cookie`, API-key and token headers are left out and the command says which ones. Pass `--include-sensitive` to send the real values.
- **The destination is explicit.** Only `http` and `https` URLs are accepted and the target is printed before anything is sent. Redirects are reported, not followed.
- **No loops.** A target that points at the bin's own capture URL is refused. Every replay carries an `x-requestbin-replay` header, and `listen --forward` does not forward a request that already has it, so two bins forwarding to each other cannot bounce a request forever.
- **Bounded.** Each delivery has a timeout (10 s by default) and only the first 64 KB of the response is read.

## Exit codes

| Code | Meaning                                                       |
| ---- | ------------------------------------------------------------- |
| 0    | Success                                                       |
| 1    | The server or the target could not be reached, or was refused |
| 2    | Usage error (unknown flag, missing argument, no bin selected) |
