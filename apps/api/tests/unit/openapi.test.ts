import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import SwaggerParser from '@apidevtools/swagger-parser';
import { parse } from 'yaml';
import { describe, expect, it } from 'vitest';
import { buildApp } from '../../src/app';
import { testConfig } from '../integration/helpers';

const specPath = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../../../docs/openapi.yaml',
);

const toOpenApiPath = (url: string) => url.replace(/:(\w+)/g, '{$1}').replace(/\/\*$/, '/{path}');

describe('docs/openapi.yaml', () => {
  it('is a valid OpenAPI 3 document', async () => {
    const api = await SwaggerParser.validate(specPath);
    expect('openapi' in api && api.openapi).toMatch(/^3\./);
  });

  it('documents exactly the routes the server registers', async () => {
    const registered = new Set<string>();
    const app = await buildApp({
      config: testConfig({ AUTH_MODE: 'optional' }),
      onRoute: ({ method, url }) => {
        for (const m of [method].flat()) registered.add(`${m.toLowerCase()} ${toOpenApiPath(url)}`);
      },
    });
    await app.close();

    const spec = parse(readFileSync(specPath, 'utf8')) as {
      paths: Record<string, Record<string, unknown>>;
    };
    const documented = new Set<string>();
    for (const [p, item] of Object.entries(spec.paths)) {
      for (const method of Object.keys(item)) {
        if (['get', 'post', 'put', 'patch', 'delete', 'options', 'head'].includes(method)) {
          documented.add(`${method} ${p}`);
        }
      }
    }
    expect([...registered].sort()).toEqual([...documented].sort());
  });

  it('declares every error code the API can return', async () => {
    const src = readFileSync(
      path.resolve(path.dirname(specPath), '../apps/api/src/lib/errors.ts'),
      'utf8',
    );
    const codes = [...src.matchAll(/'([A-Z_]{4,})'/g)].map((m) => m[1]);
    const spec = parse(readFileSync(specPath, 'utf8')) as {
      components: {
        schemas: {
          ApiError: { properties: { error: { properties: { code: { enum: string[] } } } } };
        };
      };
    };
    const documented = spec.components.schemas.ApiError.properties.error.properties.code.enum;
    expect(documented).toEqual(expect.arrayContaining([...new Set(codes)]));
  });
});
