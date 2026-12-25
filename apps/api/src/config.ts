import { z } from 'zod';

const bool = z
  .enum(['true', 'false'])
  .default('false')
  .transform((v) => v === 'true');

const schema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce.number().int().min(0).max(65535).default(3001),
    HOST: z.string().min(1).default('0.0.0.0'),
    PUBLIC_BASE_URL: z.string().url().default('http://localhost:3000'),
    API_BASE_URL: z.string().url().default('http://localhost:3001'),
    DEFAULT_BIN_TTL_SECONDS: z.coerce.number().int().min(60).default(86_400),
    MAX_BIN_TTL_SECONDS: z.coerce.number().int().min(60).default(604_800),
    MAX_REQUESTS_PER_BIN: z.coerce.number().int().min(1).default(100),
    MAX_REQUEST_BODY_BYTES: z.coerce.number().int().min(1).default(1_048_576),
    MAX_HEADER_BYTES: z.coerce.number().int().min(1024).default(16_384),
    MAX_HEADER_COUNT: z.coerce.number().int().min(1).default(100),
    TRUST_PROXY: bool,
  })
  .refine((c) => c.DEFAULT_BIN_TTL_SECONDS <= c.MAX_BIN_TTL_SECONDS, {
    message: 'DEFAULT_BIN_TTL_SECONDS must not exceed MAX_BIN_TTL_SECONDS',
    path: ['DEFAULT_BIN_TTL_SECONDS'],
  });

export type Config = z.infer<typeof schema>;

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const result = schema.safeParse(env);
  if (!result.success) {
    const details = result.error.issues
      .map((i) => `  - ${i.path.join('.') || 'config'}: ${i.message}`)
      .join('\n');
    throw new Error(`Invalid configuration:\n${details}`);
  }
  return result.data;
}
