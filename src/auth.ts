import { betterAuth } from 'better-auth';
import { APIError, createAuthMiddleware, getOAuthState } from 'better-auth/api';
import { mongodbAdapter } from 'better-auth/adapters/mongodb';
import { MongoClient } from 'mongodb';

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
      ...(env.RESEND_API_KEY && env.RESET_EMAIL_FROM
        ? {
            sendResetPassword: async ({
              user,
              url: resetUrl,
            }: {
              user: { email: string };
              url: string;
            }) => {
              const response = await fetch('https://api.resend.com/emails', {
                method: 'POST',
                headers: {
                  Authorization: `Bearer ${env.RESEND_API_KEY}`,
                  'Content-Type': 'application/json',
                },
                body: JSON.stringify({
                  from: env.RESET_EMAIL_FROM,
                  to: [user.email],
                  subject: 'Reset your nitya password',
                  text: `Reset your password using this link: ${resetUrl}`,
                }),
              });
              if (!response.ok) throw new Error('Password recovery email could not be sent.');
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
        active: { type: 'boolean', required: false, defaultValue: true, input: false },
        storeId: { type: 'string', required: false, input: false },
      },
    },
    hooks: {
      before: createAuthMiddleware(async (ctx) => {
        if (
          ctx.path === '/request-password-reset' &&
          (!env.RESEND_API_KEY || !env.RESET_EMAIL_FROM)
        ) {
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
          ['requestedRole', 'role', 'active', 'storeId'].some((key) => Object.hasOwn(ctx.body, key))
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
      }),
    },
    databaseHooks: {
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
