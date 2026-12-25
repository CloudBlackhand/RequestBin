# Examples

- `send.sh <capture-url>`: sends JSON, plain text, form, empty and HTML requests so you can see how each is displayed.
- `stripe-payment.json`: a Stripe-style event payload (fake data).
- `inert-html.txt`: markup that the dashboard must show as text and never execute.
- `wait-for-request.mjs [api-url] [timeout-seconds]`: creates a bin, waits for the first request, prints it and deletes the bin. Handy in integration tests.
