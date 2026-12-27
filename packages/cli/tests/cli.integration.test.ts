import { spawn, type ChildProcess } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { main } from '../src/cli';
import type { Io } from '../src/context';

const apiEntry = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../../apps/api/src/server.ts',
);

interface Received {
  method: string;
  url: string;
  headers: http.IncomingHttpHeaders;
  body: string;
  bytes: Buffer;
}

const freePort = () =>
  new Promise<number>((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address() as net.AddressInfo;
      server.close(() => resolve(port));
    });
  });

async function waitFor<T>(
  probe: () => T | undefined | false,
  what: string,
  ms = 15_000,
): Promise<T> {
  const deadline = Date.now() + ms;
  for (;;) {
    const value = probe();
    if (value) return value;
    if (Date.now() > deadline) throw new Error(`Timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 25));
  }
}

let api: ChildProcess;
let apiUrl: string;
let home: string;
let targetServer: http.Server;
let targetUrl: string;
let received: Received[] = [];
let targetStatus = 201;
let targetDelayMs = 0;
let targetBody: string | Buffer = '{"ok":true}';
let targetHeaders: Record<string, string> = {};

beforeAll(async () => {
  const apiPort = await freePort();
  apiUrl = `http://127.0.0.1:${apiPort}`;
  const inherited = { ...process.env };
  delete inherited.DATABASE_URL;
  api = spawn(process.execPath, ['--import', 'tsx', apiEntry], {
    env: {
      ...inherited,
      NODE_ENV: 'development',
      PORT: String(apiPort),
      HOST: '127.0.0.1',
      API_BASE_URL: apiUrl,
      PUBLIC_BASE_URL: 'http://127.0.0.1:3100',
      RATE_LIMIT_ENABLED: 'false',
    },
    stdio: 'ignore',
  });
  let up = false;
  const deadline = Date.now() + 30_000;
  while (!up && Date.now() < deadline) {
    up = await fetch(`${apiUrl}/health`).then(
      (r) => r.ok,
      () => false,
    );
    if (!up) await new Promise((r) => setTimeout(r, 100));
  }
  if (!up) throw new Error('The test API did not start');

  targetServer = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      received.push({
        method: req.method ?? '',
        url: req.url ?? '',
        headers: req.headers,
        body: Buffer.concat(chunks).toString(),
        bytes: Buffer.concat(chunks),
      });
      setTimeout(() => {
        res.writeHead(targetStatus, { 'content-type': 'application/json', ...targetHeaders });
        res.end(targetBody);
      }, targetDelayMs);
    });
  });
  await new Promise<void>((resolve) => targetServer.listen(0, '127.0.0.1', resolve));
  targetUrl = `http://127.0.0.1:${(targetServer.address() as net.AddressInfo).port}`;
});

afterAll(async () => {
  api?.kill();
  targetServer?.closeAllConnections();
  await new Promise((r) => targetServer?.close(r));
});

beforeEach(async () => {
  home = await mkdtemp(path.join(os.tmpdir(), 'rb-cli-'));
  received = [];
  targetStatus = 201;
  targetDelayMs = 0;
  targetBody = '{"ok":true}';
  targetHeaders = {};
  return () => rm(home, { recursive: true, force: true });
});

interface Run {
  code: number;
  out: string;
  err: string;
}

function makeIo(signal: AbortSignal, env: NodeJS.ProcessEnv = {}) {
  const buffers = { out: '', err: '' };
  const io: Io = {
    stdout: { write: (c) => (buffers.out += c) },
    stderr: { write: (c) => (buffers.err += c) },
    env: { REQUESTBIN_HOME: home, REQUESTBIN_API_URL: apiUrl, ...env },
    signal,
    color: false,
  };
  return { io, buffers };
}

async function run(args: string[], env: NodeJS.ProcessEnv = {}): Promise<Run> {
  const { io, buffers } = makeIo(new AbortController().signal, env);
  const code = await main(args, io);
  return { code, ...buffers };
}

/** Starts a long-running command; abort() stops it like Ctrl+C. */
function start(args: string[]) {
  const abort = new AbortController();
  const { io, buffers } = makeIo(abort.signal);
  const done = main(args, io);
  return { abort: () => abort.abort(), done, buffers };
}

async function createBin() {
  const { out } = await run(['create', '--json']);
  return JSON.parse(out) as { id: string; captureUrl: string; managementToken: string };
}

const send = (url: string, init: RequestInit = {}) => fetch(url, { method: 'POST', ...init });

describe('requestbin create', () => {
  it('creates a bin, prints its links and remembers the token', async () => {
    const res = await run(['create', '--name', 'cli test', '--ttl', '30m']);
    expect(res.code).toBe(0);
    expect(res.out).toContain('Bin created');
    expect(res.out).toMatch(/Capture URL\s+http:\/\/127\.0\.0\.1:\d+\/b\/bin_/);
    expect(res.out).toContain('requestbin listen');

    const empty = await run(['requests']);
    expect(empty).toMatchObject({ code: 0, out: 'No requests captured yet.\n' });
  });

  it('rejects an unusable ttl without calling the server', async () => {
    const res = await run(['create', '--ttl', 'soon']);
    expect(res.code).toBe(2);
    expect(res.err).toContain('Invalid ttl');
  });

  it('saves the token with owner-only permissions', async () => {
    await createBin();
    const { stat } = await import('node:fs/promises');
    const mode = (await stat(path.join(home, 'bins.json'))).mode & 0o777;
    if (process.platform !== 'win32') expect(mode).toBe(0o600);
  });
});

describe('requestbin requests / inspect', () => {
  it('lists and inspects captured requests, hiding credentials by default', async () => {
    const bin = await createBin();
    await send(`${bin.captureUrl}/hooks/stripe?source=cli`, {
      headers: { 'content-type': 'application/json', authorization: 'Bearer sk_live_secret' },
      body: '{"event":"payment.succeeded"}',
    });

    const list = await run(['requests']);
    expect(list.out).toContain('POST');
    expect(list.out).toContain('/hooks/stripe');

    const hidden = await run(['inspect', 'latest']);
    expect(hidden.code).toBe(0);
    expect(hidden.out).toContain('"event": "payment.succeeded"');
    expect(hidden.out).toContain('source = cli');
    expect(hidden.out).toContain('[REDACTED]');
    expect(hidden.out).not.toContain('sk_live_secret');

    const revealed = await run(['inspect', 'latest', '--reveal']);
    expect(revealed.out).toContain('Bearer sk_live_secret');

    const json = JSON.parse((await run(['inspect', 'latest', '--json'])).out);
    expect(json.body.parsed).toEqual({ event: 'payment.succeeded' });

    const body = await run(['inspect', 'latest', '--body-only']);
    expect(body.out).toBe('{"event":"payment.succeeded"}');
  });

  it('reports an unknown request id and a missing bin clearly', async () => {
    await createBin();
    const missing = await run(['inspect', 'req_nope']);
    expect(missing.code).toBe(1);
    expect(missing.err).toContain('Request not found');

    const none = await run(['inspect', 'latest'], { REQUESTBIN_HOME: path.join(home, 'empty') });
    expect(none.code).toBe(2);
    expect(none.err).toContain('No bin selected');
  });
});

describe('requestbin export', () => {
  async function seed() {
    const bin = await createBin();
    await send(`${bin.captureUrl}/first?n=1`, {
      headers: { 'content-type': 'application/json', authorization: 'Bearer sk_live_secret' },
      body: '{"n":1}',
    });
    await send(`${bin.captureUrl}/second`, { body: 'plain' });
    return bin;
  }

  it('exports the whole bin as JSON, oldest first, with credentials hidden', async () => {
    await seed();
    const res = await run(['export']);
    expect(res.code).toBe(0);
    const doc = JSON.parse(res.out);
    expect(doc).toMatchObject({ format: 'requestbin-export', version: 1, redacted: true });
    expect(doc.requests.map((r: { path: string }) => r.path.split('/').pop())).toEqual([
      'first',
      'second',
    ]);
    expect(res.out).not.toContain('sk_live_secret');
    expect(res.out).toContain('[REDACTED]');
  });

  it('includes credentials only with --reveal', async () => {
    await seed();
    const res = await run(['export', '--reveal']);
    expect(res.out).toContain('Bearer sk_live_secret');
    expect(JSON.parse(res.out).redacted).toBe(false);
  });

  it('writes a HAR file other tools can read', async () => {
    const bin = await seed();
    const file = path.join(home, 'out.har');
    const res = await run(['export', '--format', 'har', '-o', file]);
    expect(res).toMatchObject({ code: 0, out: '' });
    expect(res.err).toContain('Exported 2 requests');
    const { readFile } = await import('node:fs/promises');
    const har = JSON.parse(await readFile(file, 'utf8'));
    expect(har.log.version).toBe('1.2');
    expect(har.log.entries).toHaveLength(2);
    expect(har.log.entries[0].request.url).toBe(`${bin.captureUrl}/first?n=1`);
    expect(har.log.entries[0].request.postData.text).toBe('{"n":1}');
  });

  it('exports a single request', async () => {
    await seed();
    const doc = JSON.parse((await run(['export', '--request', 'latest'])).out);
    expect(doc.requests).toHaveLength(1);
    expect(doc.requests[0].path).toContain('/second');
  });

  it('exports an empty bin and rejects an unknown format', async () => {
    await createBin();
    expect(JSON.parse((await run(['export'])).out).requests).toEqual([]);
    const bad = await run(['export', '--format', 'csv']);
    expect(bad.code).toBe(2);
    expect(bad.err).toContain('--format');
  });
});

describe('requestbin replay', () => {
  it('sends the captured request to the target without credentials', async () => {
    const bin = await createBin();
    await send(`${bin.captureUrl}/hooks/stripe?source=cli&tag=a&tag=b`, {
      headers: {
        'content-type': 'application/json',
        authorization: 'Bearer sk_live_secret',
        'x-trace': 'abc',
      },
      body: '{"amount":4990}',
    });

    const res = await run(['replay', 'latest', '--to', `${targetUrl}/inbox`]);
    expect(res.code).toBe(0);
    expect(res.out).toContain('201');
    expect(res.out).toContain('"ok": true');
    expect(res.err).toContain('authorization');

    expect(received).toHaveLength(1);
    const [got] = received as [Received];
    expect(got.method).toBe('POST');
    expect(got.url).toBe('/inbox/hooks/stripe?source=cli&tag=a&tag=b');
    expect(got.body).toBe('{"amount":4990}');
    expect(got.headers['content-type']).toBe('application/json');
    expect(got.headers['x-trace']).toBe('abc');
    expect(got.headers.authorization).toBeUndefined();
    expect(got.headers['x-requestbin-replay']).toMatch(/^req_/);
  });

  it('sends credentials only with --include-sensitive', async () => {
    const bin = await createBin();
    await send(bin.captureUrl, { headers: { authorization: 'Bearer sk_live_secret' }, body: 'x' });
    await run(['replay', 'latest', '--to', targetUrl, '--include-sensitive']);
    expect(received[0]?.headers.authorization).toBe('Bearer sk_live_secret');
  });

  it('lets the user override method, headers, body and path', async () => {
    const bin = await createBin();
    await send(`${bin.captureUrl}/ignored?x=1`, { body: 'original' });
    await run([
      'replay',
      'latest',
      '--to',
      `${targetUrl}/fixed`,
      '--exact',
      '--method',
      'put',
      '-H',
      'X-Env: staging',
      '--data',
      'edited',
    ]);
    const [got] = received as [Received];
    expect([got.method, got.url, got.body, got.headers['x-env']]).toEqual([
      'PUT',
      '/fixed',
      'edited',
      'staging',
    ]);
  });

  it('exits non-zero when the target cannot be reached', async () => {
    const bin = await createBin();
    await send(bin.captureUrl);
    const dead = await freePort();
    const res = await run(['replay', 'latest', '--to', `http://127.0.0.1:${dead}`]);
    expect(res.code).toBe(1);
    expect(res.out).toContain('Could not connect');
  });

  it('times out slow targets', async () => {
    const bin = await createBin();
    await send(bin.captureUrl);
    targetDelayMs = 1500;
    const res = await run(['replay', 'latest', '--to', targetUrl, '--timeout', '200ms']);
    expect(res.code).toBe(1);
    expect(res.out).toContain('Timed out after 200 ms');
  });

  it('fails on HTTP errors only with --fail', async () => {
    const bin = await createBin();
    await send(bin.captureUrl);
    targetStatus = 500;
    expect((await run(['replay', 'latest', '--to', targetUrl])).code).toBe(0);
    expect((await run(['replay', 'latest', '--to', targetUrl, '--fail'])).code).toBe(1);
  });

  it('does not follow redirects', async () => {
    const bin = await createBin();
    await send(bin.captureUrl);
    targetStatus = 302;
    const res = await run(['replay', 'latest', '--to', targetUrl]);
    expect(res.out).toContain('302');
    expect(received).toHaveLength(1);
  });

  it('shows the response headers and a formatted JSON body, separated from the request', async () => {
    const bin = await createBin();
    await send(bin.captureUrl, { body: '{"a":1}' });
    targetBody = '{"ok":true,"nested":{"n":2}}';
    targetHeaders = { 'x-reply': 'yes' };
    const res = await run(['replay', 'latest', '--to', targetUrl]);
    expect(res.code).toBe(0);
    expect(res.out).toMatch(/Response headers/);
    expect(res.out).toMatch(/content-type: application\/json/);
    expect(res.out).toMatch(/x-reply: yes/);
    expect(res.out).toMatch(/Response body/);
    expect(res.out).toContain('"nested": {');
    expect(res.out).toMatch(/\d+ ms/);
  });

  it('labels a binary body instead of printing it', async () => {
    const bin = await createBin();
    await send(bin.captureUrl);
    targetHeaders = { 'content-type': 'application/octet-stream' };
    targetBody = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0xff, 0x01, 0x02]);
    const res = await run(['replay', 'latest', '--to', targetUrl]);
    expect(res.code).toBe(0);
    expect(res.out).toMatch(/\(binary/);
    expect(res.out).not.toContain('\u0089PNG');
  });

  it('labels a text body with NUL bytes as binary even without a binary content type', async () => {
    const bin = await createBin();
    await send(bin.captureUrl);
    targetHeaders = { 'content-type': 'text/plain' };
    targetBody = Buffer.from([0x61, 0x00, 0x62, 0x00]);
    const res = await run(['replay', 'latest', '--to', targetUrl]);
    expect(res.out).toMatch(/\(binary/);
  });

  it('notes when the response body is cut off at the cap', async () => {
    const bin = await createBin();
    await send(bin.captureUrl);
    targetHeaders = { 'content-type': 'text/plain' };
    targetBody = 'x'.repeat(70 * 1024);
    const res = await run(['replay', 'latest', '--to', targetUrl]);
    expect(res.code).toBe(0);
    expect(res.out).toMatch(/truncated/);
  });

  it('shows where a redirect points without following it', async () => {
    const bin = await createBin();
    await send(bin.captureUrl);
    targetStatus = 302;
    targetHeaders = { location: 'https://elsewhere.example.com/hook' };
    const res = await run(['replay', 'latest', '--to', targetUrl]);
    expect(res.out).toContain('302');
    expect(res.out).toMatch(/location: https:\/\/elsewhere\.example\.com\/hook/);
  });

  it('still prints the raw outcome in --json mode', async () => {
    const bin = await createBin();
    await send(bin.captureUrl);
    const res = await run(['replay', 'latest', '--to', targetUrl, '--json']);
    const parsed = JSON.parse(res.out);
    expect(parsed.outcome.response.status).toBe(201);
    expect(res.out).not.toMatch(/Response headers/);
  });

  it('refuses the bin itself, bad schemes and missing flags', async () => {
    const bin = await createBin();
    await send(bin.captureUrl);
    expect((await run(['replay', 'latest', '--to', bin.captureUrl])).err).toMatch(/loop/i);
    expect((await run(['replay', 'latest', '--to', 'ftp://example.com'])).code).toBe(2);
    expect((await run(['replay', 'latest'])).code).toBe(2);
    expect(received).toHaveLength(0);
  });
});

describe('multipart uploads', () => {
  const boundary = 'rb-cli-boundary';
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x00, 0xff, 0xfe, 0x1a]);
  const crlf = (...lines: string[]) => lines.join('\r\n');
  const upload = Buffer.concat([
    Buffer.from(
      crlf(
        `--${boundary}`,
        'Content-Disposition: form-data; name="title"',
        '',
        'Quarterly report',
        `--${boundary}`,
        'Content-Disposition: form-data; name="file"; filename="chart.png"',
        'Content-Type: image/png',
        '',
        '',
      ),
    ),
    png,
    Buffer.from(crlf('', `--${boundary}--`, '')),
  ]);
  const headers = { 'content-type': `multipart/form-data; boundary=${boundary}` };

  it('shows the parts of an upload in inspect', async () => {
    const bin = await createBin();
    await send(bin.captureUrl, { headers, body: upload });
    const res = await run(['inspect', 'latest']);
    expect(res.out).toContain('multipart, 2 parts');
    expect(res.out).toMatch(/\[1\] title\s+\d+ B/);
    expect(res.out).toContain('    Quarterly report');
    expect(res.out).toMatch(/\[2\] file\s+file chart\.png\s+image\/png\s+10 B/);
    expect(res.out).toContain('(binary, not shown)');

    const json = JSON.parse((await run(['inspect', 'latest', '--json'])).out);
    expect(json.body.multipart.parts).toHaveLength(2);
  });

  it('replays an upload byte for byte, boundary included', async () => {
    const bin = await createBin();
    await send(bin.captureUrl, { headers, body: upload });
    expect((await run(['replay', 'latest', '--to', targetUrl])).code).toBe(0);
    const [got] = received as [Received];
    expect(got.headers['content-type']).toBe(headers['content-type']);
    expect(got.bytes.equals(upload)).toBe(true);
  });

  it('forwards an upload byte for byte with listen', async () => {
    const bin = await createBin();
    const session = start(['listen', '--forward', targetUrl]);
    await waitFor(() => session.buffers.err.includes('Forwarding'), 'the listener');
    await new Promise((r) => setTimeout(r, 300));
    await send(bin.captureUrl, { headers, body: upload });
    await waitFor(() => received.length === 1, 'the delivery');
    session.abort();
    await session.done;
    expect(received[0]?.bytes.equals(upload)).toBe(true);
  });
});

describe('requestbin listen', () => {
  it('prints new requests live and ignores what was already there', async () => {
    const bin = await createBin();
    await send(`${bin.captureUrl}/before`, { body: 'old' });

    const session = start(['listen']);
    await waitFor(() => session.buffers.err.includes('Listening'), 'the listener');
    await new Promise((r) => setTimeout(r, 300));
    await send(`${bin.captureUrl}/after`, { body: 'new' });
    await waitFor(() => session.buffers.out.includes('/after'), 'the live request');
    session.abort();

    expect(await session.done).toBe(0);
    expect(session.buffers.out).not.toContain('/before');
  });

  it('forwards each request to a local app and shows the result', async () => {
    const bin = await createBin();
    await send(`${bin.captureUrl}/history`, { body: 'old' });

    const session = start(['listen', '--forward', `${targetUrl}/hook`]);
    await waitFor(() => session.buffers.err.includes('Forwarding'), 'the listener');
    await new Promise((r) => setTimeout(r, 300));

    await send(`${bin.captureUrl}/one?n=1`, {
      body: '{"n":1}',
      headers: { 'content-type': 'application/json' },
    });
    await send(`${bin.captureUrl}/two`, {
      body: 'two',
      headers: { authorization: 'Bearer sk_live_secret' },
    });
    await waitFor(() => received.length >= 2, 'both deliveries');
    await waitFor(
      () => session.buffers.out.includes('/two') && /201/.test(session.buffers.out),
      'the output',
    );
    session.abort();

    expect(await session.done).toBe(0);
    expect(received.map((r) => r.url)).toEqual(['/hook/one?n=1', '/hook/two']);
    expect(received[0]?.body).toBe('{"n":1}');
    expect(received[1]?.headers.authorization).toBeUndefined();
    expect(session.buffers.err).toContain('authorization');
    expect(session.buffers.out).toContain('201 ');
  });

  it('does not forward a request that is already a replay, so bins cannot ping-pong', async () => {
    const bin = await createBin();
    const session = start(['listen', '--forward', targetUrl]);
    await waitFor(() => session.buffers.err.includes('Forwarding'), 'the listener');
    await new Promise((r) => setTimeout(r, 300));

    await send(bin.captureUrl, {
      body: 'echo',
      headers: { 'x-requestbin-replay': 'req_elsewhere' },
    });
    await waitFor(() => session.buffers.out.includes('already a replay'), 'the skip notice');
    session.abort();
    await session.done;
    expect(received).toHaveLength(0);
  });

  it('refuses to forward to the bin itself', async () => {
    const bin = await createBin();
    const res = await run(['listen', '--forward', bin.captureUrl]);
    expect(res.code).toBe(2);
    expect(res.err).toMatch(/loop/i);
  });

  it('keeps going when the local app is down', async () => {
    const bin = await createBin();
    const dead = await freePort();
    const session = start(['listen', '--forward', `http://127.0.0.1:${dead}`]);
    await waitFor(() => session.buffers.err.includes('Forwarding'), 'the listener');
    await new Promise((r) => setTimeout(r, 300));
    await send(`${bin.captureUrl}/a`);
    await send(`${bin.captureUrl}/b`);
    await waitFor(
      () =>
        session.buffers.out.includes('/b') &&
        session.buffers.out.split('Could not connect').length > 2,
      'both failures',
    );
    session.abort();
    expect(await session.done).toBe(0);
  });

  it('emits one JSON object per request with --json', async () => {
    const bin = await createBin();
    const session = start(['listen', '--json']);
    await waitFor(() => session.buffers.err === '' && true, 'start');
    await new Promise((r) => setTimeout(r, 600));
    await send(`${bin.captureUrl}/j`, { body: 'x' });
    await waitFor(() => session.buffers.out.includes('"/b/'), 'the json line');
    session.abort();
    await session.done;
    const lines = session.buffers.out
      .trim()
      .split('\n')
      .map((l) => JSON.parse(l));
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({ type: 'request', request: { method: 'POST' } });
  });

  it('notices a stream that goes silent and reconnects', async () => {
    let streams = 0;
    let lists = 0;
    const stub = http.createServer((req, res) => {
      if (req.url?.startsWith('/api/v1/bins/bin_stub/requests')) {
        lists++;
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end('{"items":[],"nextCursor":null}');
      } else if (req.url === '/api/v1/bins/bin_stub/events') {
        streams++;
        res.writeHead(200, { 'content-type': 'text/event-stream' });
        res.write('event: ready\ndata: {"binId":"bin_stub","heartbeatSeconds":1}\n\n');
      } else res.writeHead(404).end();
    });
    await new Promise<void>((resolve) => stub.listen(0, '127.0.0.1', resolve));
    const stubUrl = `http://127.0.0.1:${(stub.address() as net.AddressInfo).port}`;

    const session = start(['listen', 'bin_stub', '--token', 'mgt_x', '--api', stubUrl]);
    await waitFor(() => streams >= 2, 'a second connection after the silence', 25_000);
    session.abort();
    expect(await session.done).toBe(0);
    expect(session.buffers.err).toContain('Connection lost');
    expect(lists).toBeGreaterThanOrEqual(3);
    stub.closeAllConnections();
    await new Promise((resolve) => stub.close(resolve));
  });

  it('stops by itself when the bin is deleted', async () => {
    const bin = await createBin();
    const session = start(['listen']);
    await waitFor(() => session.buffers.err.includes('Listening'), 'the listener');
    await new Promise((r) => setTimeout(r, 300));
    await fetch(`${apiUrl}/api/v1/bins/${bin.id}`, {
      method: 'DELETE',
      headers: { authorization: `Bearer ${bin.managementToken}` },
    });
    const code = await Promise.race([
      session.done,
      new Promise<string>((r) => setTimeout(() => r(JSON.stringify(session.buffers)), 5000)),
    ]);
    expect(code).toBe(0);
    expect(session.buffers.err).toContain('Bin deleted');
  });

  it('fails fast on a bad token', async () => {
    const bin = await createBin();
    const res = await run(['listen', bin.id, '--token', 'mgt_wrong']);
    expect(res.code).toBe(1);
    expect(res.err).toContain('Check the bin id and token');
  });
});

describe('requestbin (general)', () => {
  it('prints help and the version', async () => {
    expect((await run(['--help'])).out).toContain('Usage: requestbin');
    expect((await run(['--version'])).out).toMatch(/^\d+\.\d+\.\d+\n$/);
    expect((await run([])).code).toBe(2);
  });

  it('rejects unknown commands and unknown flags', async () => {
    expect((await run(['explode'])).code).toBe(2);
    const res = await run(['create', '--nope']);
    expect(res.code).toBe(2);
    expect(res.err).toContain('--nope');
  });

  it('explains a server that cannot be reached', async () => {
    const dead = await freePort();
    const res = await run(['create'], { REQUESTBIN_API_URL: `http://127.0.0.1:${dead}` });
    expect(res.code).toBe(1);
    expect(res.err).toContain('Could not reach');
  });
});

describe('requestbin with a workspace API key', () => {
  let teamApi: ChildProcess;
  let teamApiUrl = '';

  beforeAll(async () => {
    const port = await freePort();
    teamApiUrl = `http://127.0.0.1:${port}`;
    const inherited = { ...process.env };
    delete inherited.DATABASE_URL;
    teamApi = spawn(process.execPath, ['--import', 'tsx', apiEntry], {
      env: {
        ...inherited,
        NODE_ENV: 'development',
        PORT: String(port),
        HOST: '127.0.0.1',
        API_BASE_URL: teamApiUrl,
        PUBLIC_BASE_URL: 'http://127.0.0.1:3100',
        RATE_LIMIT_ENABLED: 'false',
        AUTH_MODE: 'optional',
      },
      stdio: 'ignore',
    });
    let up = false;
    const deadline = Date.now() + 30_000;
    while (!up && Date.now() < deadline) {
      up = await fetch(`${teamApiUrl}/health`).then(
        (r) => r.ok,
        () => false,
      );
      if (!up) await new Promise((r) => setTimeout(r, 100));
    }
    if (!up) throw new Error('The team test API did not start');
  });

  afterAll(() => teamApi?.kill());

  const post = async (
    url: string,
    token: string | undefined,
    payload?: object,
  ): Promise<{ status: number; body: { token: string; id: string } }> => {
    const res = await fetch(`${teamApiUrl}${url}`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...(token ? { authorization: `Bearer ${token}` } : {}),
      },
      ...(payload ? { body: JSON.stringify(payload) } : {}),
    });
    const body = (await res.json().catch(() => ({}))) as { token: string; id: string };
    return { status: res.status, body };
  };

  it('reads a workspace bin through the key, and fails the moment it is revoked', async () => {
    const reg = await post('/api/v1/auth/register', undefined, {
      email: 'owner@example.com',
      name: 'Owner',
      password: 'correct horse battery staple',
    });
    const session = reg.body.token as string;
    const ws = await post('/api/v1/workspaces', session, { name: 'Team' });
    const binRes = await post('/api/v1/bins', session, { workspaceId: ws.body.id });
    const bin = binRes.body as unknown as {
      id: string;
      captureUrl: string;
      managementToken: string | null;
    };
    expect(bin.managementToken).toBeNull();
    const keyRes = await post(`/api/v1/workspaces/${ws.body.id}/keys`, session, {
      name: 'cli',
      role: 'member',
    });
    const key = keyRes.body as unknown as { id: string; token: string };

    await send(bin.captureUrl, {
      body: '{"from":"ci"}',
      headers: { 'content-type': 'application/json' },
    });

    const env = { REQUESTBIN_API_URL: teamApiUrl };
    const list = await run(['requests', bin.id, '--token', key.token], env);
    expect(list.code).toBe(0);
    expect(list.out).toContain('POST');

    const inspect = await run(['inspect', 'latest', '--bin', bin.id, '--token', key.token], env);
    expect(inspect.code).toBe(0);
    expect(inspect.out).toContain('"from": "ci"');

    await fetch(`${teamApiUrl}/api/v1/workspaces/${ws.body.id}/keys/${key.id}`, {
      method: 'DELETE',
      headers: { authorization: `Bearer ${session}` },
    });
    const denied = await run(['requests', bin.id, '--token', key.token], env);
    expect(denied.code).toBe(1);
    expect(denied.err).toContain('Check the bin id and token');
  });
});
