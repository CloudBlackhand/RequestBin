#!/usr/bin/env bash
# Sends a few different kinds of requests to a bin.
# Usage: examples/send.sh http://localhost:3001/b/<BIN_ID>
set -euo pipefail
url="${1:?usage: $0 <capture-url>}"
here="$(cd "$(dirname "$0")" && pwd)"

echo "JSON webhook with a query string and a secret header"
curl -fsS -X POST "$url?source=local&tag=a&tag=b" \
  -H 'Content-Type: application/json' \
  -H 'X-Debug-Token: demo-token' \
  -H 'Authorization: Bearer sk_test_not_a_real_key' \
  --data @"$here/stripe-payment.json"; echo

echo "Plain text"
curl -fsS -X PUT "$url" -H 'Content-Type: text/plain' --data-binary 'hello from a plain text webhook'; echo

echo "Form data"
curl -fsS -X POST "$url/hooks/forms" --data-urlencode 'name=Ada Lovelace' --data-urlencode 'note=a&b=c'; echo

echo "Empty DELETE"
curl -fsS -X DELETE "$url"; echo

echo "HTML that must be rendered as text"
curl -fsS -X POST "$url" -H 'Content-Type: text/html' --data-binary @"$here/inert-html.txt"; echo
