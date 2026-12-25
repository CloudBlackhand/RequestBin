// Creates a bin, waits for the first request to arrive, prints it, deletes the bin.
// Handy in integration tests: point the system under test at the printed URL.
// Usage: node examples/wait-for-request.mjs [apiBaseUrl] [timeoutSeconds]
const api = process.argv[2] ?? 'http://127.0.0.1:3001';
const timeoutMs = Number(process.argv[3] ?? 30) * 1000;

const call = async (path, init = {}, token) => {
  const res = await fetch(api + path, {
    ...init,
    headers: {
      'content-type': 'application/json',
      ...(token && { authorization: `Bearer ${token}` }),
    },
  });
  if (!res.ok) throw new Error(`${init.method ?? 'GET'} ${path} -> ${res.status}`);
  return res.status === 204 ? null : res.json();
};

const bin = await call('/api/v1/bins', {
  method: 'POST',
  body: JSON.stringify({ name: 'wait-for-request', ttlSeconds: 600 }),
});
console.log(`Send a request to: ${bin.captureUrl}`);

try {
  const deadline = Date.now() + timeoutMs;
  let found = false;
  while (!found && Date.now() < deadline) {
    const { items } = await call(
      `/api/v1/bins/${bin.id}/requests?limit=1`,
      {},
      bin.managementToken,
    );
    if (items.length > 0) {
      const request = await call(
        `/api/v1/bins/${bin.id}/requests/${items[0].id}`,
        {},
        bin.managementToken,
      );
      console.log(
        JSON.stringify(
          {
            method: request.method,
            query: request.query,
            body: request.body.parsed ?? request.body.raw,
          },
          null,
          2,
        ),
      );
      found = true;
    } else await new Promise((resolve) => setTimeout(resolve, 500));
  }
  if (!found) {
    console.error('Timed out waiting for a request');
    process.exitCode = 1;
  }
} finally {
  await call(`/api/v1/bins/${bin.id}`, { method: 'DELETE' }, bin.managementToken).catch(() => {});
}
