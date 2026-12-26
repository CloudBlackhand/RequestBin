import type { CapturedRequestDetail, RequestListResponse } from '@requestbin/shared';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { BinStore } from '../../src/modules/storage/types';
import { createBin, createTestApp, createTestAppWithStore, type TestContext } from './helpers';

let ctx: TestContext;
beforeEach(async () => {
  ctx = await createTestApp();
});
afterEach(() => ctx.app.close());

async function detail(binId: string, requestId: string, auth: Record<string, string>) {
  const res = await ctx.app.inject({
    method: 'GET',
    url: `/api/v1/bins/${binId}/requests/${requestId}`,
    headers: auth,
  });
  return res.json<CapturedRequestDetail>();
}

describe('capture endpoint', () => {
  it('answers like an unknown bin when the bin is purged while a capture is in flight', async () => {
    let purged = false;
    const racing = await createTestAppWithStore((real) =>
      Object.assign(Object.create(real) as BinStore, {
        addRequest: async (...args: Parameters<BinStore['addRequest']>) => {
          if (!purged) {
            purged = true;
            await real.deleteExpired(new Date(Date.now() + 10 * 86_400_000));
          }
          return real.addRequest(...args);
        },
      }),
    );
    const first = await createBin(racing.app);
    const res = await racing.app.inject({
      method: 'POST',
      url: `/b/${first.bin.id}`,
      payload: 'x',
    });
    expect(res.statusCode).toBe(404);
    expect(res.json()).toMatchObject({ error: { code: 'BIN_NOT_FOUND' } });

    // The failure is contained: other bins keep capturing.
    const second = await createBin(racing.app);
    expect(
      (await racing.app.inject({ method: 'POST', url: `/b/${second.bin.id}`, payload: 'x' }))
        .statusCode,
    ).toBe(200);
    await racing.app.close();
  });

  it('exposes the parts of a multipart upload and keeps the exact bytes', async () => {
    const { bin, auth } = await createBin(ctx.app);
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0xff, 0xfe, 0x0d, 0x0a]);
    const boundary = 'rbtest';
    const lines = (...l: string[]) => l.join('\r\n');
    const payload = Buffer.concat([
      Buffer.from(
        lines(
          `--${boundary}`,
          'Content-Disposition: form-data; name="title"',
          '',
          'Hello',
          `--${boundary}`,
          'Content-Disposition: form-data; name="img"; filename="a.png"',
          'Content-Type: image/png',
          '',
          '',
        ),
      ),
      png,
      Buffer.from(lines('', `--${boundary}--`, '')),
    ]);
    const res = await ctx.app.inject({
      method: 'POST',
      url: `/b/${bin.id}`,
      headers: { 'content-type': `multipart/form-data; boundary=${boundary}` },
      payload,
    });
    expect(res.statusCode).toBe(200);

    const d = await detail(bin.id, res.json<{ requestId: string }>().requestId, auth);
    expect(d.body.multipart?.parts.map((p) => [p.name, p.filename, p.sizeBytes, p.text])).toEqual([
      ['title', null, 5, 'Hello'],
      ['img', 'a.png', 9, null],
    ]);
    expect(d.body.sizeBytes).toBe(payload.length);
    const stored =
      d.body.encoding === 'base64' ? Buffer.from(d.body.raw, 'base64') : Buffer.from(d.body.raw);
    expect(stored.equals(payload)).toBe(true);
  });

  it('returns no multipart view for other bodies, or for a multipart body that is malformed', async () => {
    const { bin, auth } = await createBin(ctx.app);
    const json = await ctx.app.inject({
      method: 'POST',
      url: `/b/${bin.id}`,
      headers: { 'content-type': 'application/json' },
      payload: '{}',
    });
    const bad = await ctx.app.inject({
      method: 'POST',
      url: `/b/${bin.id}`,
      headers: { 'content-type': 'multipart/form-data; boundary=zz' },
      payload: 'not multipart',
    });
    for (const res of [json, bad]) {
      expect(
        (await detail(bin.id, res.json<{ requestId: string }>().requestId, auth)).body.multipart,
      ).toBeNull();
    }
  });

  it('captures JSON containing an unpaired surrogate escape without failing', async () => {
    const { bin, auth } = await createBin(ctx.app);
    const body = String.raw`{"emoji":"\ud83d"}`;
    const res = await ctx.app.inject({
      method: 'POST',
      url: `/b/${bin.id}`,
      headers: { 'content-type': 'application/json' },
      payload: body,
    });
    expect(res.statusCode).toBe(200);
    const d = await detail(bin.id, res.json<{ requestId: string }>().requestId, auth);
    expect(d.body.raw).toBe(body);
    expect(d.body.isJson).toBe(false);
  });

  it('captures a JSON POST with query, headers and parsed body (journey B)', async () => {
    const { bin, auth } = await createBin(ctx.app);
    const payload = { event: 'payment.succeeded', id: 'evt_123', amount: 4990, currency: 'BRL' };
    const res = await ctx.app.inject({
      method: 'POST',
      url: `/b/${bin.id}?source=local&tag=a&tag=b`,
      headers: { 'content-type': 'application/json', 'x-debug-token': 'demo-token' },
      payload: JSON.stringify(payload),
    });
    expect(res.statusCode).toBe(200);
    const { requestId } = res.json<{ requestId: string }>();

    const d = await detail(bin.id, requestId, auth);
    expect(d.method).toBe('POST');
    expect(d.path).toBe(`/b/${bin.id}`);
    expect(d.query).toEqual({ source: ['local'], tag: ['a', 'b'] });
    expect(d.headers['x-debug-token']).toEqual(['demo-token']);
    expect(d.contentType).toBe('application/json');
    expect(d.body.isJson).toBe(true);
    expect(d.body.parsed).toEqual(payload);
    expect(d.body.raw).toBe(JSON.stringify(payload));
    expect(d.body.sizeBytes).toBe(Buffer.byteLength(JSON.stringify(payload)));
    expect(d.receivedAt).toBe('2026-12-24T18:00:00.000Z');
  });

  it('captures a text/plain body without JSON parsing (journey C)', async () => {
    const { bin, auth } = await createBin(ctx.app);
    const res = await ctx.app.inject({
      method: 'POST',
      url: `/b/${bin.id}`,
      headers: { 'content-type': 'text/plain' },
      payload: 'hello from a plain text webhook',
    });
    const d = await detail(bin.id, res.json<{ requestId: string }>().requestId, auth);
    expect(d.contentType).toBe('text/plain');
    expect(d.body.raw).toBe('hello from a plain text webhook');
    expect(d.body.isJson).toBe(false);
  });

  it.each(['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS', 'HEAD'] as const)(
    'captures %s',
    async (method) => {
      const { bin, auth } = await createBin(ctx.app);
      const res = await ctx.app.inject({ method, url: `/b/${bin.id}` });
      expect(res.statusCode).toBe(200);
      const list = await ctx.app.inject({
        method: 'GET',
        url: `/api/v1/bins/${bin.id}/requests`,
        headers: auth,
      });
      expect(list.json<RequestListResponse>().items.map((i) => i.method)).toEqual([method]);
    },
  );

  it('handles empty bodies, including JSON content type with no body', async () => {
    const { bin, auth } = await createBin(ctx.app);
    const res = await ctx.app.inject({
      method: 'POST',
      url: `/b/${bin.id}`,
      headers: { 'content-type': 'application/json' },
    });
    expect(res.statusCode).toBe(200);
    const d = await detail(bin.id, res.json<{ requestId: string }>().requestId, auth);
    expect(d.body).toMatchObject({ raw: '', isJson: false, sizeBytes: 0 });
  });

  it('keeps malformed JSON as raw text', async () => {
    const { bin, auth } = await createBin(ctx.app);
    const res = await ctx.app.inject({
      method: 'POST',
      url: `/b/${bin.id}`,
      headers: { 'content-type': 'application/json' },
      payload: '{"broken": ',
    });
    expect(res.statusCode).toBe(200);
    const d = await detail(bin.id, res.json<{ requestId: string }>().requestId, auth);
    expect(d.body).toMatchObject({ raw: '{"broken": ', isJson: false });
  });

  it('captures form data and unusual content types', async () => {
    const { bin, auth } = await createBin(ctx.app);
    const form = await ctx.app.inject({
      method: 'POST',
      url: `/b/${bin.id}`,
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      payload: 'a=1&b=two',
    });
    const odd = await ctx.app.inject({
      method: 'POST',
      url: `/b/${bin.id}`,
      headers: { 'content-type': 'application/vnd.weird+thing; charset=latin1' },
      payload: 'x',
    });
    expect(form.statusCode).toBe(200);
    expect(odd.statusCode).toBe(200);
    const d = await detail(bin.id, form.json<{ requestId: string }>().requestId, auth);
    expect(d.body.raw).toBe('a=1&b=two');
  });

  it('preserves non-UTF-8 bodies as base64', async () => {
    const { bin, auth } = await createBin(ctx.app);
    const bytes = Buffer.from([0xff, 0xfe, 0x00, 0x80]);
    const res = await ctx.app.inject({
      method: 'POST',
      url: `/b/${bin.id}`,
      headers: { 'content-type': 'application/octet-stream' },
      payload: bytes,
    });
    const d = await detail(bin.id, res.json<{ requestId: string }>().requestId, auth);
    expect(d.body.encoding).toBe('base64');
    expect(Buffer.from(d.body.raw, 'base64')).toEqual(bytes);
    expect(d.body.sizeBytes).toBe(4);
  });

  it('captures sub-paths under the bin', async () => {
    const { bin, auth } = await createBin(ctx.app);
    const res = await ctx.app.inject({ method: 'POST', url: `/b/${bin.id}/hooks/stripe?x=1` });
    expect(res.statusCode).toBe(200);
    const d = await detail(bin.id, res.json<{ requestId: string }>().requestId, auth);
    expect(d.path).toBe(`/b/${bin.id}/hooks/stripe`);
  });

  it('redacts sensitive headers by default and reveals them on request', async () => {
    const { bin, auth } = await createBin(ctx.app);
    const res = await ctx.app.inject({
      method: 'GET',
      url: `/b/${bin.id}`,
      headers: { authorization: 'Bearer secret', cookie: 'sid=1', 'x-ok': 'visible' },
    });
    const id = res.json<{ requestId: string }>().requestId;
    const redacted = await detail(bin.id, id, auth);
    expect(redacted.headers.authorization).toEqual(['[REDACTED]']);
    expect(redacted.headers.cookie).toEqual(['[REDACTED]']);
    expect(redacted.headers['x-ok']).toEqual(['visible']);
    expect(redacted.headersRedacted).toBe(true);

    const raw = await ctx.app.inject({
      method: 'GET',
      url: `/api/v1/bins/${bin.id}/requests/${id}?redact=false`,
      headers: auth,
    });
    expect(raw.json<CapturedRequestDetail>().headers.authorization).toEqual(['Bearer secret']);
  });

  it('answers CORS preflight on capture routes', async () => {
    const { bin } = await createBin(ctx.app);
    const res = await ctx.app.inject({
      method: 'OPTIONS',
      url: `/b/${bin.id}`,
      headers: { 'access-control-request-headers': 'x-custom' },
    });
    expect(res.headers['access-control-allow-origin']).toBe('*');
    expect(res.headers['access-control-allow-headers']).toBe('x-custom');
  });

  it('returns 404 for unknown bins and 404 after deletion', async () => {
    const unknown = await ctx.app.inject({ method: 'POST', url: '/b/bin_doesnotexist' });
    expect(unknown.statusCode).toBe(404);
    expect(unknown.json()).toEqual({
      error: { code: 'BIN_NOT_FOUND', message: 'Bin not found.' },
    });

    const { bin, auth } = await createBin(ctx.app);
    const del = await ctx.app.inject({
      method: 'DELETE',
      url: `/api/v1/bins/${bin.id}`,
      headers: auth,
    });
    expect(del.statusCode).toBe(204);
    const after = await ctx.app.inject({ method: 'POST', url: `/b/${bin.id}` });
    expect(after.statusCode).toBe(404);
    expect(after.json()).toEqual(unknown.json());
  });

  it('returns 410 for expired bins', async () => {
    const { bin } = await createBin(ctx.app, { ttlSeconds: 60 });
    ctx.clock.now = new Date(ctx.clock.now.getTime() + 61_000);
    const res = await ctx.app.inject({ method: 'POST', url: `/b/${bin.id}` });
    expect(res.statusCode).toBe(410);
    expect(res.json().error.code).toBe('BIN_EXPIRED');
  });
});
