import type { BinMetadata, RequestListResponse } from '@requestbin/shared';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createBin, createTestApp, type TestContext } from './helpers';

let ctx: TestContext;
beforeEach(async () => {
  ctx = await createTestApp();
});
afterEach(() => ctx.app.close());

const setResponse = (binId: string, auth: Record<string, string>, payload: object) =>
  ctx.app.inject({ method: 'PUT', url: `/api/v1/bins/${binId}/response`, headers: auth, payload });

describe('custom bin response', () => {
  it('answers captures with the configured status, headers and body', async () => {
    const { bin, auth } = await createBin(ctx.app);
    const put = await setResponse(bin.id, auth, {
      status: 201,
      headers: { 'X-Request-Id': 'abc', 'Content-Type': 'application/json' },
      body: '{"received":true}',
    });
    expect(put.statusCode).toBe(200);
    expect(put.json()).toEqual({
      status: 201,
      headers: { 'x-request-id': 'abc', 'content-type': 'application/json' },
      body: '{"received":true}',
      delayMs: 0,
    });

    const res = await ctx.app.inject({ method: 'POST', url: `/b/${bin.id}`, payload: 'hi' });
    expect(res.statusCode).toBe(201);
    expect(res.headers['x-request-id']).toBe('abc');
    expect(res.headers['content-type']).toBe('application/json');
    expect(res.body).toBe('{"received":true}');
    expect(res.headers['access-control-allow-origin']).toBe('*');
  });

  it('still records the request it answers', async () => {
    const { bin, auth } = await createBin(ctx.app);
    await setResponse(bin.id, auth, { status: 500, body: 'boom' });
    expect((await ctx.app.inject({ method: 'POST', url: `/b/${bin.id}` })).statusCode).toBe(500);
    const list = await ctx.app.inject({
      method: 'GET',
      url: `/api/v1/bins/${bin.id}/requests`,
      headers: auth,
    });
    expect(list.json<RequestListResponse>().items).toHaveLength(1);
  });

  it('defaults the content type to text/plain', async () => {
    const { bin, auth } = await createBin(ctx.app);
    await setResponse(bin.id, auth, { status: 200, body: 'ok' });
    const res = await ctx.app.inject({ method: 'GET', url: `/b/${bin.id}` });
    expect(res.headers['content-type']).toBe('text/plain; charset=utf-8');
  });

  it('sandboxes whatever it serves, including HTML', async () => {
    const { bin, auth } = await createBin(ctx.app);
    await setResponse(bin.id, auth, {
      status: 200,
      headers: { 'content-type': 'text/html' },
      body: '<script>alert(1)</script>',
    });
    const res = await ctx.app.inject({ method: 'GET', url: `/b/${bin.id}` });
    expect(res.headers['content-security-policy']).toBe('sandbox');
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.body).toBe('<script>alert(1)</script>');
  });

  it('supports an empty 204 and a HEAD request', async () => {
    const { bin, auth } = await createBin(ctx.app);
    await setResponse(bin.id, auth, { status: 204 });
    expect((await ctx.app.inject({ method: 'POST', url: `/b/${bin.id}` })).statusCode).toBe(204);
    await setResponse(bin.id, auth, { status: 202, body: 'later' });
    const head = await ctx.app.inject({ method: 'HEAD', url: `/b/${bin.id}` });
    expect(head.statusCode).toBe(202);
    expect(head.body).toBe('');
  });

  it('waits for the configured delay before answering', async () => {
    const { bin, auth } = await createBin(ctx.app);
    await setResponse(bin.id, auth, { status: 200, delayMs: 150 });
    const started = Date.now();
    const res = await ctx.app.inject({ method: 'GET', url: `/b/${bin.id}` });
    expect(res.statusCode).toBe(200);
    expect(Date.now() - started).toBeGreaterThanOrEqual(140);
  });

  it('is part of the bin metadata and can be reset to the default', async () => {
    const { bin, auth } = await createBin(ctx.app);
    const meta = () =>
      ctx.app
        .inject({ method: 'GET', url: `/api/v1/bins/${bin.id}`, headers: auth })
        .then((r) => r.json<BinMetadata>());
    expect((await meta()).response).toBeNull();

    await setResponse(bin.id, auth, { status: 418, body: 'teapot' });
    expect((await meta()).response).toMatchObject({ status: 418, body: 'teapot' });

    const del = await ctx.app.inject({
      method: 'DELETE',
      url: `/api/v1/bins/${bin.id}/response`,
      headers: auth,
    });
    expect(del.statusCode).toBe(204);
    expect((await meta()).response).toBeNull();
    const res = await ctx.app.inject({ method: 'GET', url: `/b/${bin.id}` });
    expect(res.json()).toMatchObject({ status: 'captured' });
  });

  it('accepts a 64 KB body even when JSON escaping makes the payload larger', async () => {
    const { bin, auth } = await createBin(ctx.app);
    const body = '"\n'.repeat(32 * 1024);
    const put = await setResponse(bin.id, auth, { status: 200, body });
    expect(put.statusCode).toBe(200);
    const res = await ctx.app.inject({ method: 'GET', url: `/b/${bin.id}` });
    expect(res.body).toBe(body);
  });

  it.each([
    [{ status: 99 }],
    [{ status: 200, headers: { 'set-cookie': 'a=b' } }],
    [{ status: 200, headers: { 'x-a': 'one\r\nSet-Cookie: x=1' } }],
    [{ status: 200, delayMs: 60_000 }],
    [{ status: 200, body: 'x'.repeat(64 * 1024 + 1) }],
    [{ status: 204, body: 'x' }],
    [{}],
  ])('rejects the invalid configuration %j', async (payload) => {
    const { bin, auth } = await createBin(ctx.app);
    const res = await setResponse(bin.id, auth, payload);
    expect(res.statusCode).toBe(400);
    expect(res.json()).toMatchObject({ error: { code: 'INVALID_REQUEST' } });
    const meta = await ctx.app.inject({
      method: 'GET',
      url: `/api/v1/bins/${bin.id}`,
      headers: auth,
    });
    expect(meta.json<BinMetadata>().response).toBeNull();
  });

  it('requires the management token and an existing bin', async () => {
    const { bin, auth } = await createBin(ctx.app);
    const other = await createBin(ctx.app);
    expect((await setResponse(bin.id, {}, { status: 200 })).statusCode).toBe(401);
    expect((await setResponse(bin.id, other.auth, { status: 200 })).statusCode).toBe(401);
    expect(
      (await ctx.app.inject({ method: 'DELETE', url: `/api/v1/bins/${bin.id}/response` }))
        .statusCode,
    ).toBe(401);

    await ctx.app.inject({ method: 'DELETE', url: `/api/v1/bins/${bin.id}`, headers: auth });
    expect((await setResponse(bin.id, auth, { status: 200 })).statusCode).toBe(410);
  });

  it('allows PUT in the dashboard CORS preflight', async () => {
    const res = await ctx.app.inject({
      method: 'OPTIONS',
      url: '/api/v1/bins/bin_x/response',
      headers: { origin: 'http://web.test' },
    });
    expect(res.headers['access-control-allow-methods']).toContain('PUT');
  });

  it('keeps one bin from affecting another', async () => {
    const a = await createBin(ctx.app);
    const b = await createBin(ctx.app);
    await setResponse(a.bin.id, a.auth, { status: 503, body: 'down' });
    expect((await ctx.app.inject({ method: 'GET', url: `/b/${b.bin.id}` })).statusCode).toBe(200);
  });
});
