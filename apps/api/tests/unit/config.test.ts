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

describe('limits configuration', () => {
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
