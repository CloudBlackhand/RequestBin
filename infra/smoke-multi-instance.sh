#!/usr/bin/env bash
# Checks that two API instances sharing one database behave as one service.
# Usage: infra/smoke-multi-instance.sh <api-a-url> <api-b-url>
set -euo pipefail
a="${1:?usage: $0 <api-a-url> <api-b-url>}"
b="${2:?usage: $0 <api-a-url> <api-b-url>}"
work="$(mktemp -d)"
pids=()
cleanup() {
  for pid in "${pids[@]:-}"; do kill "$pid" 2>/dev/null || true; done
  rm -rf "$work"
}
trap cleanup EXIT

fail() { echo "FAIL: $*" >&2; exit 1; }

# Waits until a file contains a fixed string.
wait_for() {
  local file="$1" text="$2" what="$3"
  for _ in $(seq 1 100); do
    grep -qF -- "$text" "$file" 2>/dev/null && return 0
    sleep 0.1
  done
  echo "--- stream so far ($what) ---" >&2
  cat "$file" >&2 || true
  fail "timed out waiting for: $what"
}

stream() {
  local base="$1" out="$2"
  curl -fsSN "$base/api/v1/bins/$id/events" -H "authorization: Bearer $token" >"$out" 2>/dev/null &
  pids+=("$!")
  wait_for "$out" "event: ready" "stream ready on $base"
}

echo "1. both instances are healthy"
curl -fsS "$a/health" >/dev/null || fail "$a is not healthy"
curl -fsS "$b/health" >/dev/null || fail "$b is not healthy"

echo "2. a bin created on A is readable on B"
created="$(curl -fsS -X POST "$a/api/v1/bins" -H 'content-type: application/json' -d '{"name":"smoke"}')"
id="$(echo "$created" | jq -r .id)"
token="$(echo "$created" | jq -r .managementToken)"
curl -fsS "$b/api/v1/bins/$id" -H "authorization: Bearer $token" | jq -e ".id == \"$id\"" >/dev/null \
  || fail "B does not know the bin A created"

echo "3. a request captured on A reaches a dashboard connected to B"
stream "$b" "$work/b.sse"
curl -fsS -X POST "$a/b/$id/from-a?via=smoke" -H 'content-type: application/json' -d '{"n":1}' >/dev/null
wait_for "$work/b.sse" "event: request" "request event on B"
wait_for "$work/b.sse" "/from-a" "the path of the request captured on A"

echo "4. a request captured on B reaches a dashboard connected to A"
stream "$a" "$work/a.sse"
curl -fsS -X POST "$b/b/$id/from-b" -d 'two' >/dev/null
wait_for "$work/a.sse" "/from-b" "the path of the request captured on B"

echo "5. both instances list both requests"
for base in "$a" "$b"; do
  count="$(curl -fsS "$base/api/v1/bins/$id/requests" -H "authorization: Bearer $token" | jq '.items | length')"
  [ "$count" = 2 ] || fail "$base lists $count requests, expected 2"
done

echo "6. clearing on A is announced on B"
curl -fsS -X DELETE "$a/api/v1/bins/$id/requests" -H "authorization: Bearer $token" >/dev/null
wait_for "$work/b.sse" "event: cleared" "cleared event on B"

echo "7. deleting on B ends the stream on A"
curl -fsS -X DELETE "$b/api/v1/bins/$id" -H "authorization: Bearer $token" >/dev/null
wait_for "$work/a.sse" "event: deleted" "deleted event on A"

echo "OK: two instances behave as one service"
