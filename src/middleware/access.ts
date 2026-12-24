import { accessCookie, verifyAccessToken } from '../access-token.ts';
import { fromNodeHeaders } from 'better-auth/node';
import type { RequestHandler } from 'express';
import type { Auth } from '../auth.ts';

export type Role = 'customer' | 'manager' | 'admin';

export function canAccess(
  user: {
    role?: string | null;
    active?: boolean | null;
    blocked?: boolean | null;
    storeId?: string | null;
  },
  roles: readonly Role[],
) {
  return (
    user.active === true &&
    user.blocked !== true &&
    roles.some((role) => role === user.role) &&
    (user.role !== 'manager' || Boolean(user.storeId))
  );
}

export function requireRole(auth: Auth, ...roles: Role[]): RequestHandler {
  return async (req, res, next) => {
    const token =
      req.get('authorization')?.match(/^Bearer ([^ ]+)$/i)?.[1] ??
      req.headers.cookie
        ?.split(';')
        .map((part) => part.trim())
        .find((part) => part.startsWith(`${accessCookie}=`))
        ?.slice(accessCookie.length + 1);
    const secret = auth.options.secret;
    const identity =
      token && typeof secret === 'string'
        ? await verifyAccessToken(secret, token).catch(() => null)
        : null;
    if (!identity) {
      res.set('X-Nitya-Access-Renew', '1');
      res.status(401).json({ error: { code: 'INVALID_ACCESS_TOKEN', message: 'Sign in first.' } });
      return;
    }
    const session = await auth.api
      .getSession({
        headers: fromNodeHeaders(req.headers),
        query: { disableCookieCache: true },
      })
      .catch((error: unknown) => {
        console.error('Session lookup failed', {
          requestId: res.getHeader('X-Request-Id'),
          type: error instanceof Error ? error.name : 'UNKNOWN',
        });
        return undefined;
      });
    if (session === undefined) {
      res.status(503).json({
        error: {
          code: 'SESSION_UNAVAILABLE',
          message: 'Session verification temporarily unavailable. Please try again.',
        },
      });
      return;
    }
    if (!session) {
      res.status(401).json({ error: { code: 'UNAUTHENTICATED', message: 'Sign in first.' } });
      return;
    }
    if (session.user.id !== identity.userId || session.session.id !== identity.sessionId) {
      res.set('X-Nitya-Access-Renew', '1');
      res.status(401).json({ error: { code: 'UNAUTHENTICATED', message: 'Sign in first.' } });
      return;
    }
    if (!canAccess(session.user, roles)) {
      res.status(403).json({ error: { code: 'FORBIDDEN', message: 'Access not granted.' } });
      return;
    }
    res.locals.user = session.user;
    next();
  };
}
