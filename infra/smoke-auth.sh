#!/usr/bin/env bash
# Checks the team path end to end against an API running with AUTH_MODE=required:
# registration, login, workspaces, bins by session, keys, revocation, invites and audit.
# Usage: infra/smoke-auth.sh <api-url>
set -euo pipefail
api="${1:?usage: $0 <api-url>}"

fail() { echo "FAIL: $*" >&2; exit 1; }

post() { # post <path> <json> [token] -> body on stdout; fails unless 2xx
  local path="$1" data="$2" token="${3:-}"
  local args=(-fsS -X POST -H 'content-type: application/json' -d "$data")
  [ -n "$token" ] && args+=(-H "authorization: Bearer $token")
  curl "${args[@]}" "$api$path"
}

status() { # status <method> <path> [token] [data] -> the HTTP status code
  local method="$1" path="$2" token="${3:-}" data="${4:-}"
  local args=(-s -o /dev/null -w '%{http_code}' -X "$method")
  [ -n "$token" ] && args+=(-H "authorization: Bearer $token")
  [ -n "$data" ] && args+=(-H 'content-type: application/json' -d "$data")
  curl "${args[@]}" "$api$path"
}

echo "1. the API is healthy and accounts are on"
curl -fsS "$api/health" >/dev/null || fail "$api is not healthy"
curl -fsS "$api/api/v1/auth/config" | jq -e '.mode == "required"' >/dev/null \
  || fail "AUTH_MODE is not required on $api"

echo "2. anonymous bin creation is refused"
code="$(status POST /api/v1/bins '' '{"name":"anon"}')"
[ "$code" = 401 ] || fail "anonymous creation returned $code, expected 401"

echo "3. the first account registers, and registration closes behind it"
owner="$(post /api/v1/auth/register '{"email":"owner@smoke.test","name":"Owner","password":"smoke-pass-123"}')"
otoken="$(echo "$owner" | jq -r .token)"
[ "${otoken#rbs_}" != "$otoken" ] || fail "register did not return an rbs_ token"
code="$(status POST /api/v1/auth/register '' '{"email":"second@smoke.test","name":"Second","password":"smoke-pass-123"}')"
[ "$code" = 403 ] || fail "late registration returned $code, expected 403"

echo "4. login rejects a wrong password and accepts the right one"
code="$(status POST /api/v1/auth/login '' '{"email":"owner@smoke.test","password":"wrong-password"}')"
[ "$code" = 401 ] || fail "wrong password returned $code, expected 401"
post /api/v1/auth/login '{"email":"owner@smoke.test","password":"smoke-pass-123"}' | jq -e '.token' >/dev/null \
  || fail "login with the right password failed"

echo "5. a workspace, and a bin in it with no management token"
ws="$(post /api/v1/workspaces '{"name":"smoke team"}' "$otoken")"
wsid="$(echo "$ws" | jq -r .id)"
bin="$(post /api/v1/bins '{"workspaceId":"'"$wsid"'","name":"hooks"}' "$otoken")"
id="$(echo "$bin" | jq -r .id)"
[ "$(echo "$bin" | jq -r .managementToken)" = "null" ] \
  || fail "a workspace bin must not carry a management token"

echo "6. capture is public; reading needs the session"
curl -fsS -X POST "$api/b/$id/hook" -H 'content-type: application/json' -d '{"ok":true}' >/dev/null
count="$(curl -fsS "$api/api/v1/bins/$id/requests" -H "authorization: Bearer $otoken" | jq '.items | length')"
[ "$count" = 1 ] || fail "the session could not read the capture"
code="$(status GET "/api/v1/bins/$id/requests")"
[ "$code" = 401 ] || fail "a stranger read the bin (got $code, expected 401)"

echo "7. an API key reads, and dies the moment it is revoked"
key="$(post "/api/v1/workspaces/$wsid/keys" '{"name":"ci","role":"member"}' "$otoken")"
rbk="$(echo "$key" | jq -r .token)"
[ "${rbk#rbk_}" != "$rbk" ] || fail "key creation did not return an rbk_ token"
curl -fsS "$api/api/v1/bins/$id/requests" -H "authorization: Bearer $rbk" | jq -e '.items | length == 1' >/dev/null \
  || fail "the key could not read the bin"
keyid="$(echo "$key" | jq -r .id)"
code="$(status DELETE "/api/v1/workspaces/$wsid/keys/$keyid" "$otoken")"
[ "$code" = 200 ] || [ "$code" = 204 ] || fail "revoking the key returned $code"
code="$(status GET "/api/v1/bins/$id/requests" "$rbk")"
[ "$code" = 401 ] || fail "a revoked key still reads (got $code)"

echo "8. an invitation joins a member who can read the bin"
invite="$(post "/api/v1/workspaces/$wsid/invites" '{"role":"member"}' "$otoken")"
itoken="$(echo "$invite" | jq -r .token)"
member="$(post /api/v1/auth/register '{"email":"member@smoke.test","name":"Member","password":"smoke-pass-456","inviteToken":"'"$itoken"'"}')"
mtoken="$(echo "$member" | jq -r .token)"
[ "${mtoken#rbs_}" != "$mtoken" ] || fail "invite registration did not sign the member in"
curl -fsS "$api/api/v1/bins/$id/requests" -H "authorization: Bearer $mtoken" | jq -e '.items | length == 1' >/dev/null \
  || fail "the invited member could not read the bin"
code="$(status GET "/api/v1/workspaces/$wsid/keys" "$mtoken")"
[ "$code" = 403 ] || fail "a member managed keys (got $code, expected 403)"

echo "9. the audit log records the path, without secrets"
audit="$(curl -fsS "$api/api/v1/workspaces/$wsid/audit" -H "authorization: Bearer $otoken")"
echo "$audit" | jq -e '[.items[].action] | any(. == "bin-created")' >/dev/null \
  || fail "audit has no bin-created entry"
echo "$audit" | jq -e '[.items[].action] | any(. == "invite-accepted")' >/dev/null \
  || fail "audit has no invite-accepted entry"
echo "$audit" | grep -q "smoke-pass" && fail "the audit log leaks a password"
echo "$audit" | grep -q "$otoken" && fail "the audit log leaks a session token"
code="$(status GET "/api/v1/workspaces/$wsid/audit" "$mtoken")"
[ "$code" = 403 ] || fail "a member read the audit log (got $code, expected 403)"

echo "10. logout ends the session"
post /api/v1/auth/logout '{}' "$otoken" >/dev/null
code="$(status GET /api/v1/auth/me "$otoken")"
[ "$code" = 401 ] || fail "the session survived logout (got $code)"

echo "auth smoke test passed"
