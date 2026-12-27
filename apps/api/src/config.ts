import { z } from 'zod';

const bool = z
  .enum(['true', 'false'])
  .default('false')
  .transform((v) => v === 'true');

/** The browser sends origins in their canonical form, so that is the form that has to be configured. */
function parseOrigin(entry: string): string | null {
  let url: URL;
  try {
    url = new URL(entry);
  } catch {
    return null;
  }
  const plain = url.pathname === '/' && !url.search && !url.hash && !url.username && !url.password;
  return (url.protocol === 'http:' || url.protocol === 'https:') && plain ? url.origin : null;
}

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
    MAX_BIN_BYTES: z.coerce.number().int().min(1).default(10_485_760),
    MAX_REQUEST_BODY_BYTES: z.coerce.number().int().min(1).default(1_048_576),
    MAX_HEADER_BYTES: z.coerce.number().int().min(1024).default(16_384),
    MAX_HEADER_COUNT: z.coerce.number().int().min(1).default(100),
    REQUEST_TIMEOUT_SECONDS: z.coerce.number().int().min(1).default(60),
    TRUST_PROXY: bool,
    CORS_ALLOWED_ORIGINS: z
      .string()
      .optional()
      .transform((value, ctx) => {
        const entries = (value ?? '')
          .split(',')
          .map((o) => o.trim())
          .filter(Boolean);
        if (entries.length === 0) return undefined;
        const origins: string[] = [];
        for (const entry of entries) {
          const origin = parseOrigin(entry);
          if (!origin) {
            ctx.issues.push({
              code: 'custom',
              input: value,
              message: `"${entry}" is not an origin. Use scheme://host[:port] with no path, query or credentials.`,
            });
            return z.NEVER;
          }
          origins.push(origin);
        }
        return origins;
      }),
    RATE_LIMIT_ENABLED: z
      .enum(['true', 'false'])
      .default('true')
      .transform((v) => v === 'true'),
    RATE_LIMIT_WINDOW_SECONDS: z.coerce.number().int().min(1).default(60),
    RATE_LIMIT_MAX_REQUESTS: z.coerce.number().int().min(1).default(60),
    RATE_LIMIT_IP_MAX_REQUESTS: z.coerce.number().int().min(1).default(300),
    RATE_LIMIT_BIN_CREATE_MAX: z.coerce.number().int().min(1).default(20),
    RATE_LIMIT_MANAGEMENT_MAX: z.coerce.number().int().min(1).default(600),
    SSE_HEARTBEAT_SECONDS: z.coerce.number().int().min(1).default(20),
    SSE_MAX_BUFFERED_BYTES: z.coerce.number().int().min(1024).default(1_048_576),
    DATABASE_URL: z.string().url().optional(),
    /** `off`: no accounts. `optional`: accounts next to anonymous bins. `required`: only signed-in callers create bins. */
    AUTH_MODE: z.enum(['off', 'optional', 'required']).default('off'),
    /** scrypt cost as a power of two. Each step doubles the time and memory a sign-in takes. */
    PASSWORD_SCRYPT_LOG_N: z.coerce.number().int().min(10).max(20).default(15),
    SESSION_TTL_SECONDS: z.coerce.number().int().min(60).default(604_800),
    /** Sign-in and sign-up attempts per address in one window. */
    RATE_LIMIT_AUTH_MAX: z.coerce.number().int().min(1).default(20),
    /** Sign-in attempts per account in one window, wherever they come from. */
    RATE_LIMIT_LOGIN_ACCOUNT_MAX: z.coerce.number().int().min(1).default(10),
    /** How API instances tell each other about new requests. `auto` uses PostgreSQL when there is one. */
    EVENT_BUS: z.enum(['auto', 'memory', 'postgres']).default('auto'),
    AUTO_MIGRATE: z
      .enum(['true', 'false'])
      .default('true')
      .transform((v) => v === 'true'),
    CLEANUP_INTERVAL_SECONDS: z.coerce.number().int().min(1).default(300),
    BIN_TOMBSTONE_SECONDS: z.coerce.number().int().min(0).default(86_400),
  })
  .refine((c) => c.MAX_BIN_BYTES >= c.MAX_REQUEST_BODY_BYTES, {
    message: 'MAX_BIN_BYTES must not be smaller than MAX_REQUEST_BODY_BYTES',
    path: ['MAX_BIN_BYTES'],
  })
  .refine((c) => c.NODE_ENV !== 'production' || c.DATABASE_URL, {
    message: 'DATABASE_URL is required in production',
    path: ['DATABASE_URL'],
  })
  .refine((c) => c.AUTH_MODE === 'off' || c.DATABASE_URL || c.NODE_ENV !== 'production', {
    message: 'AUTH_MODE needs DATABASE_URL in production',
    path: ['AUTH_MODE'],
  })
  .refine((c) => c.EVENT_BUS !== 'postgres' || c.DATABASE_URL, {
    message: 'EVENT_BUS=postgres needs DATABASE_URL',
    path: ['EVENT_BUS'],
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
