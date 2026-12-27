import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Config } from '../../config';
import { toPublicUser, type AuthService } from './auth-service';

const email = z.preprocess(
  (v) => (typeof v === 'string' ? v.trim().toLowerCase() : v),
  z.email().max(254),
);
const newPassword = z.string().min(10).max(128);

const registerSchema = z.object({
  email,
  name: z.string().trim().min(1).max(100),
  password: newPassword,
  inviteToken: z.string().min(1).max(200).optional(),
});

const loginSchema = z.object({
  email: z.string().min(1).max(254),
  password: z.string().min(1).max(128),
});

const passwordSchema = z.object({
  currentPassword: z.string().min(1).max(128),
  newPassword,
});

export interface AuthRoutesOptions {
  auth: AuthService;
  config: Config;
  /** Counts an attempt against one account and throws 429 when it has had too many. */
  limitAccount: (key: string) => void;
}

export async function authRoutes(app: FastifyInstance, opts: AuthRoutesOptions) {
  const { auth, config, limitAccount } = opts;
  const agent = (ua: string | undefined) => ua ?? null;

  app.get('/api/v1/auth/config', async () => ({
    mode: config.AUTH_MODE,
    registrationOpen: await auth.registrationOpen(),
  }));

  app.post('/api/v1/auth/register', async (req, reply) => {
    const input = registerSchema.parse(req.body);
    const ua = agent(req.headers['user-agent']);
    const { inviteToken, ...account } = input;
    const signedIn = inviteToken
      ? await auth.registerWithInvite({ ...account, inviteToken }, ua)
      : await auth.registerFirstUser(account, ua);
    return reply.code(201).send(signedIn);
  });

  app.post('/api/v1/auth/login', async (req) => {
    const { email: rawEmail, password } = loginSchema.parse(req.body);
    limitAccount(rawEmail.trim().toLowerCase());
    return auth.login(rawEmail, password, agent(req.headers['user-agent']));
  });

  app.get('/api/v1/auth/me', async (req) => {
    const { user } = await auth.requireSession(req.headers.authorization);
    return { user: toPublicUser(user) };
  });

  app.post('/api/v1/auth/logout', async (req, reply) => {
    const { session } = await auth.requireSession(req.headers.authorization);
    await auth.logout(session);
    return reply.code(204).send();
  });

  app.post('/api/v1/auth/password', async (req, reply) => {
    const current = await auth.requireSession(req.headers.authorization);
    const { currentPassword, newPassword: next } = passwordSchema.parse(req.body);
    await auth.changePassword(current, currentPassword, next);
    return reply.code(204).send();
  });
}
