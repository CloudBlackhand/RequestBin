import { describe, expect, it, vi } from 'vitest';
import { createDatabase } from '../../src/db/client';

const URL = 'postgresql://user:secret@127.0.0.1:1/requestbin';

describe('createDatabase', () => {
  it('survives errors on idle connections, which pg reports as pool errors', async () => {
    const onError = vi.fn();
    const { pool } = createDatabase(URL, { onError });
    expect(() =>
      pool.emit('error', new Error('terminating connection due to administrator command')),
    ).not.toThrow();
    expect(onError).toHaveBeenCalledTimes(1);
    expect(onError.mock.calls[0]?.[0]).toBeInstanceOf(Error);
    await pool.end();
  });

  it('never logs the connection string by default', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { pool } = createDatabase(URL);
    pool.emit('error', new Error('connect failed for postgresql://user:secret@host/db'));
    const logged = spy.mock.calls.flat().join(' ');
    spy.mockRestore();
    expect(logged).toContain('database connection error');
    expect(logged).not.toContain('secret');
    await pool.end();
  });

  it('bounds how long a connection or a query may take', async () => {
    const { pool } = createDatabase(URL);
    expect(pool.options).toMatchObject({
      max: 10,
      connectionTimeoutMillis: 5000,
      idleTimeoutMillis: 30_000,
      statement_timeout: 15_000,
      query_timeout: 20_000,
    });
    await pool.end();
  });

  it('allows long statements when asked, for migrations', async () => {
    const { pool } = createDatabase(URL, { statementTimeoutMs: 0 });
    expect(pool.options.statement_timeout).toBeUndefined();
    expect(pool.options.query_timeout).toBeUndefined();
    await pool.end();
  });
});
