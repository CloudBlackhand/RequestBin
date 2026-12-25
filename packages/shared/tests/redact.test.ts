import { describe, expect, it } from 'vitest';
import { redactHeaders } from '../src';

describe('redactHeaders', () => {
  it('masks sensitive headers case-insensitively and keeps the rest', () => {
    const input = {
      Authorization: ['Bearer abc'],
      'set-cookie': ['a=1', 'b=2'],
      'x-api-key': ['k'],
      'content-type': ['application/json'],
    };
    expect(redactHeaders(input)).toEqual({
      Authorization: ['[REDACTED]'],
      'set-cookie': ['[REDACTED]', '[REDACTED]'],
      'x-api-key': ['[REDACTED]'],
      'content-type': ['application/json'],
    });
  });

  it('does not mutate its input', () => {
    const input = { cookie: ['a=1'] };
    redactHeaders(input);
    expect(input.cookie).toEqual(['a=1']);
  });
});
