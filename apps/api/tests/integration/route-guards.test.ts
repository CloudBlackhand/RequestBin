import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../../src/app';
import { createBin, createTestApp, testConfig, type TestContext } from './helpers';

/** Routes that anyone may call. Every other route must belong to one bin and need its management token. */
const PUBLIC = new Set([
  'POST /api/v1/bins',
  'GET /health',
  'GET /api/v1/auth/config',
  'POST /api/v1/auth/register',
  'POST /api/v1/auth/login',
  'POST /api/v1/invites/preview',
]);
/** Account routes that act on the signed-in user and so need a live session. */
const SESSION = new Set([
  'GET /api/v1/auth/me',
  'POST /api/v1/auth/logout',
  'POST /api/v1/auth/password',
  'POST /api/v1/invites/accept',
]);
/** Workspace routes are all session routes; `workspace-access.test.ts` checks who may use each. */
const isSession = (r: Route) =>
  SESSION.has(`${r.method} ${r.url}`) || r.url.startsWith('/api/v1/workspaces');
const CAPTURE = /^\/b\/:binId(\/\*)?$/;
/** Share-link routes: the bearer token is the whole credential, resolved uniformly in share-routes. */
const SHARE = /^\/api\/v1\/share(\/requests(\/:requestId)?)?$/;
const MANAGEMENT = '/api/v1/bins/:binId';

interface Route {
  method: string;
  url: string;
}

async function registeredRoutes(): Promise<Route[]> {
  const routes: Route[] = [];
  const app = await buildApp({
    config: testConfig({ AUTH_MODE: 'optional' }),
    onRoute: ({ method, url }) => {
      for (const m of [method].flat()) routes.push({ method: m, url });
    },
  });
  await app.close();
  return routes;
}

const isManagement = (r: Route) =>
  (r.url === MANAGEMENT || r.url.startsWith(`${MANAGEMENT}/`)) &&
  r.method !== 'HEAD' &&
  r.method !== 'OPTIONS';

const fill = (url: string, binId: string) =>
  url.replace(':binId', binId).replace(':requestId', 'req_x');

/** Minimal valid input, so a request that gets past authorization is not rejected for its shape. */
const payloadFor = (r: Route) =>
  r.method === 'PUT' && r.url.endsWith('/response') ? { status: 200 } : undefined;

let ctx: TestContext;
beforeEach(async () => {
  // The loops create two bins per management route; rate limiting is covered in its own file.
  ctx = await createTestApp({ RATE_LIMIT_ENABLED: 'false' });
});
afterEach(() => ctx.app.close());

describe('route guards', () => {
  it('knows every route: each is public, a capture route, or a management route', async () => {
    const unclassified = (await registeredRoutes())
      .filter((r) => r.method !== 'HEAD' && r.method !== 'OPTIONS')
      .filter(
        (r) =>
          !PUBLIC.has(`${r.method} ${r.url}`) &&
          !isSession(r) &&
          !CAPTURE.test(r.url) &&
          !SHARE.test(r.url) &&
          !isManagement(r),
      )
      .map((r) => `${r.method} ${r.url}`);
    expect(
      unclassified,
      'A new route needs a decision: add it to PUBLIC here on purpose, or put it under /api/v1/bins/:binId so it is guarded.',
    ).toEqual([]);
  });

  it('finds the management routes it is meant to guard', async () => {
    const found = (await registeredRoutes())
      .filter(isManagement)
      .map((r) => `${r.method} ${r.url}`);
    expect(found).toEqual(
      expect.arrayContaining([
        `GET ${MANAGEMENT}`,
        `DELETE ${MANAGEMENT}`,
        `PUT ${MANAGEMENT}/response`,
        `DELETE ${MANAGEMENT}/response`,
        `GET ${MANAGEMENT}/requests`,
        `DELETE ${MANAGEMENT}/requests`,
        `GET ${MANAGEMENT}/requests/:requestId`,
        `GET ${MANAGEMENT}/search`,
        `GET ${MANAGEMENT}/events`,
      ]),
    );
  });

  it('rejects every management route without the right token, and reveals nothing about the bin', async () => {
    const routes = (await registeredRoutes()).filter(isManagement);
    const mine = await createBin(ctx.app);
    const other = await createBin(ctx.app);
    const attempts: Record<string, string>[] = [
      {},
      { authorization: 'Bearer nope' },
      other.auth,
      { authorization: mine.bin.managementToken },
    ];

    for (const route of routes) {
      const send = (binId: string, headers: Record<string, string>) =>
        ctx.app.inject({
          method: route.method as 'GET',
          url: `${fill(route.url, binId)}${route.url.endsWith('/search') ? '?q=x' : ''}`,
          headers,
          payload: payloadFor(route),
        });
      const label = `${route.method} ${route.url}`;

      const unknown = await send('bin_does_not_exist', other.auth);
      expect(unknown.statusCode, label).toBe(401);
      for (const headers of attempts) {
        const res = await send(mine.bin.id, headers);
        expect(res.statusCode, `${label} with ${JSON.stringify(Object.keys(headers))}`).toBe(401);
        expect(res.json(), label).toEqual(unknown.json());
      }
    }
    expect(await ctx.store.getBin(mine.bin.id)).toMatchObject({ deletedAt: null });
  });

  it('rejects every session route without a live session', async () => {
    const app = await createTestApp({ AUTH_MODE: 'optional', RATE_LIMIT_ENABLED: 'false' });
    try {
      const routes = (await registeredRoutes()).filter(
        (r) => isSession(r) && r.method !== 'HEAD' && r.method !== 'OPTIONS',
      );
      expect(routes.length).toBeGreaterThan(SESSION.size);
      for (const route of routes) {
        for (const headers of [{}, { authorization: 'Bearer rbs_nope' }]) {
          const res = await app.app.inject({
            method: route.method as 'GET',
            url: route.url,
            headers,
            payload: route.method === 'POST' ? {} : undefined,
          });
          expect(res.statusCode, `${route.method} ${route.url}`).toBe(401);
          expect(res.json().error.code).toBe('UNAUTHORIZED');
        }
      }
    } finally {
      await app.app.close();
    }
  });

  it('tells the owner a bin is deleted or expired on every management route', async () => {
    const routes = (await registeredRoutes()).filter(isManagement);

    for (const route of routes) {
      const label = `${route.method} ${route.url}`;
      const request = (binId: string, headers: Record<string, string>) =>
        ctx.app.inject({
          method: route.method as 'GET',
          url: `${fill(route.url, binId)}${route.url.endsWith('/search') ? '?q=x' : ''}`,
          headers,
          payload: payloadFor(route),
        });

      const deleted = await createBin(ctx.app);
      await ctx.store.markBinDeleted(deleted.bin.id, ctx.clock.now);
      const d = await request(deleted.bin.id, deleted.auth);
      expect([d.statusCode, d.json().error.code], label).toEqual([410, 'BIN_DELETED']);

      const expiring = await createBin(ctx.app, { ttlSeconds: 60 });
      const later = new Date(ctx.clock.now.getTime() + 120_000);
      const before = ctx.clock.now;
      ctx.clock.now = later;
      const e = await request(expiring.bin.id, expiring.auth);
      ctx.clock.now = before;
      expect([e.statusCode, e.json().error.code], label).toEqual([410, 'BIN_EXPIRED']);
    }
  });
});
