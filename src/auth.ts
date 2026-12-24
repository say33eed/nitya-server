import { accessCookie, accessLifetime, issueAccessToken } from './access-token.ts';
import { betterAuth } from 'better-auth';
import { APIError, createAuthMiddleware, getOAuthState } from 'better-auth/api';
import { mongodbAdapter } from 'better-auth/adapters/mongodb';
import { MongoClient, ObjectId } from 'mongodb';
import { recoveryConfigured, sendRecoveryEmail } from './recovery-email.ts';

export function validPassword(value: unknown): boolean {
  return (
    typeof value === 'string' &&
    value.length >= 6 &&
    value.length <= 128 &&
    /[A-Z]/.test(value) &&
    /[a-z]/.test(value)
  );
}

export function registrationRole(value: unknown): 'customer' | 'manager' {
  return value === 'manager' ? 'manager' : 'customer';
}

export function createAuth(env: NodeJS.ProcessEnv) {
  const {
    MONGODB_URI,
    BETTER_AUTH_URL,
    BETTER_AUTH_SECRET,
    GOOGLE_CLIENT_ID,
    GOOGLE_CLIENT_SECRET,
  } = env;
  if (
    !MONGODB_URI &&
    !BETTER_AUTH_URL &&
    !BETTER_AUTH_SECRET &&
    !GOOGLE_CLIENT_ID &&
    !GOOGLE_CLIENT_SECRET
  )
    return null;
  if (!MONGODB_URI || !BETTER_AUTH_URL || !BETTER_AUTH_SECRET || BETTER_AUTH_SECRET.length < 32) {
    throw new Error('Set MONGODB_URI, BETTER_AUTH_URL and a 32+ character BETTER_AUTH_SECRET.');
  }
  const url = new URL(BETTER_AUTH_URL);
  if (
    url.origin !== BETTER_AUTH_URL ||
    !['https:', 'http:'].includes(url.protocol) ||
    (env.RENDER && url.protocol !== 'https:')
  ) {
    throw new Error('BETTER_AUTH_URL must be the bare frontend origin (HTTPS on Render).');
  }
  if (Boolean(GOOGLE_CLIENT_ID) !== Boolean(GOOGLE_CLIENT_SECRET))
    throw new Error('Set both Google OAuth credentials or neither.');
  const client = new MongoClient(MONGODB_URI, { serverSelectionTimeoutMS: 10000 });
  const db = client.db(env.MONGODB_DB || 'nitya');
  const auth = betterAuth({
    appName: 'nitya',
    baseURL: url.origin,
    basePath: '/api/auth',
    secret: BETTER_AUTH_SECRET,
    trustedOrigins: [url.origin],
    database: mongodbAdapter(db, { client }),
    emailAndPassword: {
      enabled: true,
      minPasswordLength: 6,
      maxPasswordLength: 128,
      autoSignIn: false,
      resetPasswordTokenExpiresIn: 1800,
      revokeSessionsOnPasswordReset: true,
      ...(recoveryConfigured(env)
        ? {
            sendResetPassword: async ({ user, url: resetUrl }) => {
              try {
                await sendRecoveryEmail(env, user.email, resetUrl);
              } catch {
                // Keep the public response independent of account existence.
                console.error('Password recovery email delivery failed.');
              }
            },
          }
        : {}),
    },
    socialProviders:
      GOOGLE_CLIENT_ID && GOOGLE_CLIENT_SECRET
        ? {
            google: {
              clientId: GOOGLE_CLIENT_ID,
              clientSecret: GOOGLE_CLIENT_SECRET,
              disableImplicitSignUp: true,
            },
          }
        : {},
    advanced: {
      useSecureCookies: url.protocol === 'https:',
      defaultCookieAttributes: {
        sameSite: 'lax',
        httpOnly: true,
        secure: url.protocol === 'https:',
      },
    },
    session: { cookieCache: { enabled: false } },
    user: {
      additionalFields: {
        requestedRole: { type: 'string', required: false },
        role: { type: 'string', required: false, defaultValue: 'customer', input: false },
        blocked: { type: 'boolean', required: false, defaultValue: false, input: false },
        active: { type: 'boolean', required: false, defaultValue: true, input: false },
        storeId: { type: 'string', required: false, input: false },
      },
    },
    hooks: {
      after: createAuthMiddleware(async (ctx) => {
        const session = ctx.context.newSession;
        if (session) {
          const token = await issueAccessToken(
            BETTER_AUTH_SECRET,
            session.user.id,
            session.session.id,
          );
          ctx.setCookie(accessCookie, token, {
            httpOnly: true,
            secure: url.protocol === 'https:',
            sameSite: 'lax',
            path: '/',
            maxAge: accessLifetime,
          });
        } else if (ctx.path === '/sign-out') {
          ctx.setCookie(accessCookie, '', {
            httpOnly: true,
            secure: url.protocol === 'https:',
            sameSite: 'lax',
            path: '/',
            maxAge: 0,
          });
        }
      }),
      before: createAuthMiddleware(async (ctx) => {
        if (ctx.path === '/request-password-reset' && !recoveryConfigured(env)) {
          throw new APIError('BAD_REQUEST', {
            message: 'Password recovery email is not configured.',
          });
        }
        if (ctx.path === '/sign-in/social') {
          const role = ctx.body?.additionalData?.requestedRole;
          if (ctx.body?.requestSignUp === true && role !== 'customer' && role !== 'manager') {
            throw new APIError('BAD_REQUEST', { message: 'Choose Normal User or Store Manager.' });
          }
        }
        if (ctx.path === '/sign-up/email') {
          if (!['customer', 'manager'].includes(ctx.body?.requestedRole)) {
            throw new APIError('BAD_REQUEST', { message: 'Choose Normal User or Store Manager.' });
          }
        }
        if (
          ctx.path === '/update-user' &&
          ctx.body &&
          ['requestedRole', 'role', 'active', 'blocked', 'storeId'].some((key) =>
            Object.hasOwn(ctx.body, key),
          )
        ) {
          throw new APIError('BAD_REQUEST', {
            message: 'Account access fields cannot be changed here.',
          });
        }
        const field =
          ctx.path === '/sign-up/email'
            ? 'password'
            : ['/change-password', '/reset-password', '/set-password'].includes(ctx.path)
              ? 'newPassword'
              : null;
        if (field && !validPassword(ctx.body?.[field])) {
          throw new APIError('BAD_REQUEST', {
            message: 'Use 6–128 characters with uppercase and lowercase letters.',
          });
        }
        if (ctx.path === '/reset-password') {
          const token = ctx.body?.token ?? ctx.query?.token;
          const password = ctx.body?.newPassword;
          if (typeof token !== 'string' || !token || typeof password !== 'string') {
            throw new APIError('BAD_REQUEST', {
              message: 'This reset link is invalid or expired.',
            });
          }
          const verification = await ctx.context.internalAdapter.findVerificationValue(
            `reset-password:${token}`,
          );
          if (!verification || new Date(verification.expiresAt).getTime() <= Date.now()) {
            throw new APIError('BAD_REQUEST', {
              message: 'This reset link is invalid or expired.',
            });
          }
          const accounts = await ctx.context.internalAdapter.findAccounts(verification.value);
          const credential = accounts.find((account) => account.providerId === 'credential');
          if (
            credential?.password &&
            (await ctx.context.password.verify({ hash: credential.password, password }))
          ) {
            throw new APIError('BAD_REQUEST', {
              message: 'Choose a new password different from your current password.',
            });
          }
        }
      }),
    },
    databaseHooks: {
      session: {
        create: {
          before: async (session) => {
            const ids: (string | ObjectId)[] = [session.userId];
            if (ObjectId.isValid(session.userId)) ids.push(new ObjectId(session.userId));
            const user = await db
              .collection<{ _id: string | ObjectId; blocked?: boolean }>('user')
              .findOne({ _id: { $in: ids } });
            if (user?.blocked === true)
              throw new APIError('FORBIDDEN', { message: 'Your account is blocked.' });
            return { data: session };
          },
        },
      },
      user: {
        create: {
          before: async (user, ctx) => {
            const oauthState =
              ctx?.path === '/callback/:id'
                ? await getOAuthState<{ requestedRole?: string }>()
                : undefined;
            const selected =
              ctx?.path === '/sign-up/email' ? user.requestedRole : oauthState?.requestedRole;
            if (selected !== 'customer' && selected !== 'manager') {
              throw new APIError('BAD_REQUEST', {
                message: 'Choose Normal User or Store Manager.',
              });
            }
            const role = registrationRole(selected);
            return {
              data: {
                ...user,
                requestedRole: role,
                role,
                active: role === 'customer',
                storeId: undefined,
              },
            };
          },
        },
      },
    },
  });
  return { auth, client, db };
}
export type Auth = NonNullable<ReturnType<typeof createAuth>>['auth'];
