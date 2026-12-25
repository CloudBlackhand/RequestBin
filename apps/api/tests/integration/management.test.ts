import type { BinMetadata, CreateBinResponse, RequestListResponse } from '@requestbin/shared';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { hashToken } from '../../src/lib/security';
import { createBin, createTestApp, type TestContext } from './helpers';

let ctx: TestContext;
beforeEach(async () => {
  ctx = await createTestApp({ MAX_REQUESTS_PER_BIN: '5' });
});
afterEach(() => ctx.app.close());

const send = (binId: string, n: number) =>
  Promise.all(
    Array.from({ length: n }, (_, i) =>
      ctx.app.inject({ method: 'POST', url: `/b/${binId}?i=${i}`, payload: 'x' }),
    ),
  );

describe('bin lifecycle', () => {
  it('creates a bin with separate capture and management credentials', async () => {
    const { res, bin } = await createBin(ctx.app, {
      name: 'Payment webhook test',
      ttlSeconds: 3600,
    });
    expect(res.statusCode).toBe(201);
    expect(bin.name).toBe('Payment webhook test');
    expect(bin.captureUrl).toBe(`http://api.test/b/${bin.id}`);
    expect(bin.dashboardUrl).toBe(
      `http://web.test/dashboard/${bin.id}#token=${bin.managementToken}`,
    );
    expect(bin.expiresAt).toBe('2026-12-24T19:00:00.000Z');
    expect(bin.managementToken).not.toContain(bin.id);
    const stored = await ctx.store.getBin(bin.id);
    expect(stored?.managementTokenHash).toBe(hashToken(bin.managementToken));
    expect(JSON.stringify(stored)).not.toContain(bin.managementToken);
  });

  it('applies the default TTL and accepts an empty body', async () => {
    const res = await ctx.app.inject({ method: 'POST', url: '/api/v1/bins' });
    expect(res.statusCode).toBe(201);
    expect(res.json<CreateBinResponse>().expiresAt).toBe('2026-12-25T18:00:00.000Z');
  });

  it('rejects invalid creation input', async () => {
    for (const body of [
      { ttlSeconds: 5 },
      { ttlSeconds: 999_999_999 },
      { name: '' },
      { ttlSeconds: 'x' },
    ]) {
      const res = await ctx.app.inject({ method: 'POST', url: '/api/v1/bins', payload: body });
      expect(res.statusCode, JSON.stringify(body)).toBe(400);
      expect(res.json().error.code).toBe('INVALID_REQUEST');
    }
  });

  it('generates unique, high-entropy ids', async () => {
    const bins = await Promise.all([1, 2, 3].map(() => createBin(ctx.app)));
    expect(new Set(bins.map((b) => b.bin.id)).size).toBe(3);
    expect(bins[0]?.bin.id).toMatch(/^bin_[A-Za-z0-9_-]{32}$/);
  });

  it('returns metadata including the request count', async () => {
    const { bin, auth } = await createBin(ctx.app);
    await send(bin.id, 2);
    const res = await ctx.app.inject({
      method: 'GET',
      url: `/api/v1/bins/${bin.id}`,
      headers: auth,
    });
    expect(res.json<BinMetadata>()).toMatchObject({ id: bin.id, requestCount: 2 });
  });

  it('accepts a JSON content type with an empty body (HTTP clients set it on DELETE and bodiless POST)', async () => {
    const { bin, auth } = await createBin(ctx.app);
    const jsonAuth = { ...auth, 'content-type': 'application/json' };
    const created = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/bins',
      headers: { 'content-type': 'application/json' },
    });
    expect(created.statusCode).toBe(201);
    const cleared = await ctx.app.inject({
      method: 'DELETE',
      url: `/api/v1/bins/${bin.id}/requests`,
      headers: jsonAuth,
    });
    expect(cleared.statusCode).toBe(204);
    const deleted = await ctx.app.inject({
      method: 'DELETE',
      url: `/api/v1/bins/${bin.id}`,
      headers: jsonAuth,
    });
    expect(deleted.statusCode).toBe(204);
  });

  it('still rejects malformed JSON with 400', async () => {
    const res = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/bins',
      headers: { 'content-type': 'application/json' },
      payload: '{nope',
    });
    expect([res.statusCode, res.json().error.code]).toEqual([400, 'INVALID_REQUEST']);
  });
});

describe('authorization', () => {
  it('requires a valid management token on every management route', async () => {
    const a = await createBin(ctx.app);
    const b = await createBin(ctx.app);
    const base = `/api/v1/bins/${a.bin.id}`;
    const routes = [
      ['GET', base],
      ['DELETE', base],
      ['GET', `${base}/requests`],
      ['DELETE', `${base}/requests`],
      ['GET', `${base}/requests/req_x`],
    ] as const;
    const attempts = [
      {},
      { authorization: 'Bearer nope' },
      b.auth,
      { authorization: a.bin.managementToken },
    ];
    for (const [method, url] of routes) {
      for (const headers of attempts) {
        const res = await ctx.app.inject({ method, url, headers });
        expect(res.statusCode, `${method} ${url}`).toBe(401);
        expect(res.json().error.code).toBe('UNAUTHORIZED');
      }
    }
  });

  it('does not reveal whether a bin exists', async () => {
    const real = await createBin(ctx.app);
    const wrong = await ctx.app.inject({
      method: 'GET',
      url: `/api/v1/bins/${real.bin.id}`,
      headers: { authorization: 'Bearer wrong' },
    });
    const unknown = await ctx.app.inject({
      method: 'GET',
      url: '/api/v1/bins/bin_unknown',
      headers: { authorization: 'Bearer wrong' },
    });
    expect(wrong.statusCode).toBe(unknown.statusCode);
    expect(wrong.json()).toEqual(unknown.json());
  });

  it('shows expired and deleted states to the owner', async () => {
    const expired = await createBin(ctx.app, { ttlSeconds: 60 });
    const deleted = await createBin(ctx.app);
    await ctx.app.inject({
      method: 'DELETE',
      url: `/api/v1/bins/${deleted.bin.id}`,
      headers: deleted.auth,
    });
    ctx.clock.now = new Date(ctx.clock.now.getTime() + 120_000);
    const e = await ctx.app.inject({
      method: 'GET',
      url: `/api/v1/bins/${expired.bin.id}`,
      headers: expired.auth,
    });
    const d = await ctx.app.inject({
      method: 'GET',
      url: `/api/v1/bins/${deleted.bin.id}`,
      headers: deleted.auth,
    });
    expect([e.statusCode, e.json().error.code]).toEqual([410, 'BIN_EXPIRED']);
    expect([d.statusCode, d.json().error.code]).toEqual([410, 'BIN_DELETED']);
  });
});

describe('request history', () => {
  it('lists newest first with cursor pagination', async () => {
    const { bin, auth } = await createBin(ctx.app);
    for (let i = 0; i < 5; i++) {
      await ctx.app.inject({ method: 'POST', url: `/b/${bin.id}?i=${i}` });
    }
    const page1 = (
      await ctx.app.inject({
        method: 'GET',
        url: `/api/v1/bins/${bin.id}/requests?limit=2`,
        headers: auth,
      })
    ).json<RequestListResponse>();
    expect(page1.items).toHaveLength(2);
    expect(page1.nextCursor).toBeTruthy();
    const page2 = (
      await ctx.app.inject({
        method: 'GET',
        url: `/api/v1/bins/${bin.id}/requests?limit=2&cursor=${page1.nextCursor}`,
        headers: auth,
      })
    ).json<RequestListResponse>();
    const page3 = (
      await ctx.app.inject({
        method: 'GET',
        url: `/api/v1/bins/${bin.id}/requests?limit=2&cursor=${page2.nextCursor}`,
        headers: auth,
      })
    ).json<RequestListResponse>();
    const ids = [...page1.items, ...page2.items, ...page3.items].map((i) => i.id);
    expect(ids).toHaveLength(5);
    expect(ids).toEqual([...ids].sort().reverse());
    expect(page3.nextCursor).toBeNull();
  });

  it('rejects invalid pagination input', async () => {
    const { bin, auth } = await createBin(ctx.app);
    for (const q of ['limit=0', 'limit=1000', 'cursor=!!!']) {
      const res = await ctx.app.inject({
        method: 'GET',
        url: `/api/v1/bins/${bin.id}/requests?${q}`,
        headers: auth,
      });
      expect(res.statusCode, q).toBe(400);
    }
  });

  it('keeps only the most recent MAX_REQUESTS_PER_BIN requests', async () => {
    const { bin, auth } = await createBin(ctx.app);
    for (let i = 0; i < 8; i++) await ctx.app.inject({ method: 'POST', url: `/b/${bin.id}` });
    const res = await ctx.app.inject({
      method: 'GET',
      url: `/api/v1/bins/${bin.id}`,
      headers: auth,
    });
    expect(res.json<BinMetadata>().requestCount).toBe(5);
  });

  it('returns 404 for an unknown request id and does not cross bins', async () => {
    const a = await createBin(ctx.app);
    const b = await createBin(ctx.app);
    const cap = await ctx.app.inject({ method: 'POST', url: `/b/${a.bin.id}` });
    const id = cap.json<{ requestId: string }>().requestId;
    const own = await ctx.app.inject({
      method: 'GET',
      url: `/api/v1/bins/${a.bin.id}/requests/${id}`,
      headers: a.auth,
    });
    const cross = await ctx.app.inject({
      method: 'GET',
      url: `/api/v1/bins/${b.bin.id}/requests/${id}`,
      headers: b.auth,
    });
    expect(own.statusCode).toBe(200);
    expect(cross.statusCode).toBe(404);
  });

  it('clears history without deleting the bin', async () => {
    const { bin, auth } = await createBin(ctx.app);
    await send(bin.id, 3);
    const del = await ctx.app.inject({
      method: 'DELETE',
      url: `/api/v1/bins/${bin.id}/requests`,
      headers: auth,
    });
    expect(del.statusCode).toBe(204);
    const list = await ctx.app.inject({
      method: 'GET',
      url: `/api/v1/bins/${bin.id}/requests`,
      headers: auth,
    });
    expect(list.json<RequestListResponse>().items).toEqual([]);
    const cap = await ctx.app.inject({ method: 'POST', url: `/b/${bin.id}` });
    expect(cap.statusCode).toBe(200);
  });

  it('removes captured requests when a bin is deleted', async () => {
    const { bin, auth } = await createBin(ctx.app);
    await send(bin.id, 2);
    await ctx.app.inject({ method: 'DELETE', url: `/api/v1/bins/${bin.id}`, headers: auth });
    expect(await ctx.store.countRequests(bin.id)).toBe(0);
  });
});

describe('misc', () => {
  it('exposes a health endpoint', async () => {
    const res = await ctx.app.inject({ method: 'GET', url: '/health' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ status: 'ok' });
  });

  it('uses the shared error shape for unknown routes', async () => {
    const res = await ctx.app.inject({ method: 'GET', url: '/nope' });
    expect(res.statusCode).toBe(404);
    expect(res.json().error.code).toBe('NOT_FOUND');
  });
});
