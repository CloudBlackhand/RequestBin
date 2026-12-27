import type { SearchResponse } from '@requestbin/shared';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createBin, createTestApp, type TestContext } from './helpers';

let ctx: TestContext;
beforeEach(async () => {
  ctx = await createTestApp({ MAX_REQUESTS_PER_BIN: '300', RATE_LIMIT_ENABLED: 'false' });
});
afterEach(() => ctx.app.close());

async function setup() {
  const { bin, auth } = await createBin(ctx.app);
  const post = async (
    suffix: string,
    init: { headers?: Record<string, string>; payload?: string | Buffer },
  ) => {
    const res = await ctx.app.inject({
      method: 'POST',
      url: `/b/${bin.id}${suffix}`,
      headers: init.headers,
      payload: init.payload ?? '',
    });
    expect(res.statusCode).toBe(200);
  };
  const search = async (q: string, extra = '') => {
    const res = await ctx.app.inject({
      method: 'GET',
      url: `/api/v1/bins/${bin.id}/search?q=${encodeURIComponent(q)}${extra}`,
      headers: auth,
    });
    return { res, body: res.json<SearchResponse>() };
  };
  return { bin, auth, post, search };
}

describe('GET /api/v1/bins/:binId/search', () => {
  it('finds text in the body, a header value, a header name, the query and the path, and says where', async () => {
    const { post, search } = await setup();
    await post('/orders', {
      payload: 'invoice INV-1001 paid',
      headers: { 'content-type': 'text/plain' },
    });
    await post('/x', { headers: { 'x-trace': 'trace-abc-1001' } });
    await post('/y?customer=acme', {});
    await post('/inv-path', {});

    const byBody = (await search('inv-1001')).body;
    expect(byBody.items).toHaveLength(1);
    expect(byBody.items[0]!.matches).toEqual(['body']);

    const byHeaderValue = (await search('trace-abc')).body;
    expect(byHeaderValue.items.map((i) => i.matches)).toEqual([['headers']]);

    const byHeaderName = (await search('x-trace')).body;
    expect(byHeaderName.items).toHaveLength(1);

    const byQuery = (await search('acme')).body;
    expect(byQuery.items.map((i) => i.matches)).toEqual([['query']]);

    const byPath = (await search('inv-path')).body;
    expect(byPath.items.map((i) => i.matches)).toEqual([['path']]);
  });

  it('is case-insensitive, newest first, and returns summaries', async () => {
    const { post, search } = await setup();
    await post('/a', { payload: 'Hello World' });
    await post('/b', { payload: 'say hello' });
    const { body } = await search('HELLO');
    expect(body.items.map((i) => i.path.split('/').pop())).toEqual(['b', 'a']);
    expect(body.items[0]).toMatchObject({ method: 'POST', sizeBytes: 9 });
    expect(body.truncated).toBe(false);
  });

  it('treats the text literally, not as a pattern', async () => {
    const { post, search } = await setup();
    await post('/a', { payload: 'a.c' });
    await post('/b', { payload: 'abc' });
    await post('/c', { payload: '100% sure_' });
    expect((await search('a.c')).body.items).toHaveLength(1);
    expect((await search('.*')).body.items).toHaveLength(0);
    expect((await search('100%')).body.items).toHaveLength(1);
    expect((await search('%')).body.items).toHaveLength(1);
    expect((await search('re_')).body.items.map((i) => i.path.split('/').pop())).toEqual(['c']);
  });

  it('never matches the hidden value of a credential header', async () => {
    const { post, search } = await setup();
    await post('/a', { headers: { authorization: 'Bearer sk_live_topsecret' } });
    expect((await search('topsecret')).body.items).toHaveLength(0);
    expect((await search('authorization')).body.items).toHaveLength(1);
  });

  it('does not search inside binary bodies', async () => {
    const { post, search } = await setup();
    await post('/bin', {
      headers: { 'content-type': 'application/octet-stream' },
      payload: Buffer.from([0xff, 0xfe, 0x41, 0x42, 0x43, 0x44]),
    });
    expect((await search('ABCD')).body.items).toHaveLength(0);
    expect((await search('/bin')).body.items).toHaveLength(1);
  });

  it('searches multipart text parts', async () => {
    const { post, search } = await setup();
    const boundary = 'XBOUND';
    const payload = `--${boundary}\r\nContent-Disposition: form-data; name="note"\r\n\r\nneedle-in-part\r\n--${boundary}--\r\n`;
    await post('/up', {
      headers: { 'content-type': `multipart/form-data; boundary=${boundary}` },
      payload,
    });
    expect((await search('needle-in-part')).body.items).toHaveLength(1);
  });

  it('caps the result count and says so', async () => {
    const { post, search } = await setup();
    for (let i = 0; i < 5; i++) await post(`/r${i}`, { payload: 'common' });
    const { body } = await search('common', '&limit=3');
    expect(body.items).toHaveLength(3);
    expect(body.truncated).toBe(true);
    expect((await search('common', '&limit=5')).body.truncated).toBe(false);
  });

  it('scans past the first page of a large bin', async () => {
    const { post, search } = await setup();
    await post('/oldest', { payload: 'rare-marker' });
    for (let i = 0; i < 130; i++) await post(`/n${i}`, { payload: 'noise' });
    const { body } = await search('rare-marker');
    expect(body.items.map((i) => i.path.split('/').pop())).toEqual(['oldest']);
  });

  it('rejects an empty or oversized query and requires the management token', async () => {
    const { bin, auth } = await setup();
    for (const q of ['', 'x'.repeat(201)]) {
      const res = await ctx.app.inject({
        method: 'GET',
        url: `/api/v1/bins/${bin.id}/search?q=${q}`,
        headers: auth,
      });
      expect(res.statusCode).toBe(400);
    }
    const noAuth = await ctx.app.inject({
      method: 'GET',
      url: `/api/v1/bins/${bin.id}/search?q=a`,
    });
    expect(noAuth.statusCode).toBe(401);
  });
});
