import { describe, expect, it } from 'vitest';
import { loadConfig } from '../../src/config';

describe('loadConfig', () => {
  it('applies documented defaults', () => {
    const c = loadConfig({});
    expect(c).toMatchObject({
      PORT: 3001,
      DEFAULT_BIN_TTL_SECONDS: 86_400,
      MAX_REQUEST_BODY_BYTES: 1_048_576,
      MAX_REQUESTS_PER_BIN: 100,
      TRUST_PROXY: false,
    });
  });

  it('fails with a readable message on invalid values', () => {
    expect(() => loadConfig({ PORT: 'abc' })).toThrow(/Invalid configuration[\s\S]*PORT/);
    expect(() => loadConfig({ TRUST_PROXY: 'yes' })).toThrow(/TRUST_PROXY/);
    expect(() => loadConfig({ API_BASE_URL: 'not a url' })).toThrow(/API_BASE_URL/);
  });

  it('rejects a default TTL above the maximum', () => {
    expect(() =>
      loadConfig({ DEFAULT_BIN_TTL_SECONDS: '1000', MAX_BIN_TTL_SECONDS: '500' }),
    ).toThrow(/DEFAULT_BIN_TTL_SECONDS/);
  });
});

describe('database configuration', () => {
  it('is optional outside production', () => {
    expect(loadConfig({}).DATABASE_URL).toBeUndefined();
  });

  it('is required in production', () => {
    expect(() => loadConfig({ NODE_ENV: 'production' })).toThrow(/DATABASE_URL/);
    expect(
      loadConfig({ NODE_ENV: 'production', DATABASE_URL: 'postgresql://u:p@db:5432/rb' }),
    ).toMatchObject({
      AUTO_MIGRATE: true,
      CLEANUP_INTERVAL_SECONDS: 300,
      BIN_TOMBSTONE_SECONDS: 86_400,
    });
  });
});

describe('CORS_ALLOWED_ORIGINS', () => {
  const origins = (value: string) =>
    loadConfig({ CORS_ALLOWED_ORIGINS: value }).CORS_ALLOWED_ORIGINS;

  it('defaults to the dashboard origin when unset or empty', () => {
    expect(loadConfig({}).CORS_ALLOWED_ORIGINS).toBeUndefined();
    expect(origins('')).toBeUndefined();
  });

  it('accepts several origins and ignores blanks around commas', () => {
    expect(origins(' http://localhost:3000 , https://app.example.com ,')).toEqual([
      'http://localhost:3000',
      'https://app.example.com',
    ]);
  });

  it('normalises a trailing slash and the case of the host, which would never match the Origin header', () => {
    expect(origins('http://LocalHost:3000/, https://App.Example.com')).toEqual([
      'http://localhost:3000',
      'https://app.example.com',
    ]);
    expect(origins('https://app.example.com:443')).toEqual(['https://app.example.com']);
  });

  it.each([
    ['a path', 'http://localhost:3000/app'],
    ['a query', 'http://localhost:3000?x=1'],
    ['a fragment', 'http://localhost:3000/#top'],
    ['credentials', 'http://user:pw@localhost:3000'],
    ['no scheme', 'localhost:3000'],
    ['a scheme that is not http', 'ftp://localhost'],
    ['a wildcard', '*'],
    ['garbage', 'not a url'],
  ])('rejects %s and names the offending value', (_name, value) => {
    let message = '';
    try {
      origins(`http://ok.example.com,${value}`);
    } catch (err) {
      message = (err as Error).message;
    }
    expect(message).toContain('CORS_ALLOWED_ORIGINS');
    expect(message).toContain(value);
  });
});

describe('EVENT_BUS', () => {
  it('defaults to auto, which uses PostgreSQL when there is one', () => {
    expect(loadConfig({}).EVENT_BUS).toBe('auto');
    expect(loadConfig({ EVENT_BUS: 'memory' }).EVENT_BUS).toBe('memory');
  });

  it('refuses postgres without a database and unknown values', () => {
    expect(() => loadConfig({ EVENT_BUS: 'postgres' })).toThrow(
      /EVENT_BUS=postgres needs DATABASE_URL/,
    );
    expect(
      loadConfig({ EVENT_BUS: 'postgres', DATABASE_URL: 'postgresql://u:p@localhost/db' })
        .EVENT_BUS,
    ).toBe('postgres');
    expect(() => loadConfig({ EVENT_BUS: 'redis' })).toThrow(/EVENT_BUS/);
  });
});

describe('limits configuration', () => {
  it('caps what a stalled event-stream client may queue', () => {
    expect(loadConfig({}).SSE_MAX_BUFFERED_BYTES).toBe(1_048_576);
    expect(() => loadConfig({ SSE_MAX_BUFFERED_BYTES: '10' })).toThrow(/SSE_MAX_BUFFERED_BYTES/);
  });

  it('gives uploads one minute by default and rejects a zero timeout', () => {
    expect(loadConfig({}).REQUEST_TIMEOUT_SECONDS).toBe(60);
    expect(() => loadConfig({ REQUEST_TIMEOUT_SECONDS: '0' })).toThrow(/REQUEST_TIMEOUT_SECONDS/);
  });

  it('rejects a per-bin byte cap smaller than the maximum body', () => {
    expect(() => loadConfig({ MAX_BIN_BYTES: '100', MAX_REQUEST_BODY_BYTES: '1000' })).toThrow(
      /MAX_BIN_BYTES/,
    );
  });

  it('has safe rate-limit defaults', () => {
    expect(loadConfig({})).toMatchObject({
      RATE_LIMIT_ENABLED: true,
      RATE_LIMIT_WINDOW_SECONDS: 60,
      RATE_LIMIT_MAX_REQUESTS: 60,
      MAX_BIN_BYTES: 10_485_760,
    });
  });
});

describe('AUTH_MODE', () => {
  it('defaults to off, so existing installs keep working without accounts', () => {
    expect(loadConfig({}).AUTH_MODE).toBe('off');
  });

  it('accepts optional and required, and rejects anything else', () => {
    expect(loadConfig({ AUTH_MODE: 'optional' }).AUTH_MODE).toBe('optional');
    expect(loadConfig({ AUTH_MODE: 'required' }).AUTH_MODE).toBe('required');
    expect(() => loadConfig({ AUTH_MODE: 'on' })).toThrow(/AUTH_MODE/);
  });

  it('needs a database in production, where accounts must survive a restart', () => {
    expect(() => loadConfig({ NODE_ENV: 'production', AUTH_MODE: 'optional' })).toThrow(
      /DATABASE_URL/,
    );
    expect(
      loadConfig({
        NODE_ENV: 'production',
        AUTH_MODE: 'required',
        DATABASE_URL: 'postgresql://u:p@db:5432/rb',
      }).AUTH_MODE,
    ).toBe('required');
  });
});
