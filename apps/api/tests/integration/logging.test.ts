import { Writable } from 'node:stream';
import { afterEach, describe, expect, it } from 'vitest';
import { buildApp } from '../../src/app';
import type { CreateBinResponse } from '@requestbin/shared';
import { testConfig } from './helpers';

let close: (() => Promise<unknown>) | undefined;
afterEach(() => close?.());

describe('structured logs', () => {
  it('never contain tokens, credentials, bodies, query strings or bin ids', async () => {
    const lines: string[] = [];
    const logStream = new Writable({
      write(chunk, _enc, cb) {
        lines.push(String(chunk));
        cb();
      },
    });
    const app = await buildApp({ config: testConfig(), logStream });
    close = () => app.close();

    const created = await app.inject({
      method: 'POST',
      url: '/api/v1/bins',
      payload: { name: 'SECRET-NAME' },
    });
    const bin = created.json<CreateBinResponse>();
    await app.inject({
      method: 'POST',
      url: `/b/${bin.id}?apikey=QUERY-SECRET`,
      headers: {
        authorization: 'Bearer HEADER-SECRET',
        cookie: 'sid=COOKIE-SECRET',
        'content-type': 'text/plain',
      },
      payload: 'BODY-SECRET',
    });
    await app.inject({
      method: 'GET',
      url: `/api/v1/bins/${bin.id}/requests`,
      headers: { authorization: `Bearer ${bin.managementToken}` },
    });
    await app.inject({
      method: 'GET',
      url: `/api/v1/bins/${bin.id}`,
      headers: { authorization: 'Bearer WRONG-TOKEN' },
    });

    const output = lines.join('');
    expect(output).toContain('request completed');
    for (const secret of [
      'HEADER-SECRET',
      'COOKIE-SECRET',
      'BODY-SECRET',
      'QUERY-SECRET',
      'WRONG-TOKEN',
      'SECRET-NAME',
      bin.managementToken as string,
      bin.id,
    ]) {
      expect(output, secret).not.toContain(secret);
    }
  });
});
