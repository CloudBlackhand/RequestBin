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
