import express from 'express';
import type { Db } from 'mongodb';
import { catalogue } from './routes/catalogue.ts';
import { toNodeHandler } from 'better-auth/node';
import type { Auth } from './auth.ts';
import { requireRole } from './middleware/access.ts';
import { randomUUID } from 'node:crypto';
import { handleError, notFound } from './middleware/errors.ts';
import { health } from './routes/health.ts';

export function createApp(auth?: Auth, db?: Db) {
  const app = express();
  app.disable('x-powered-by');
  app.use((_req, res, next) => {
    res.set('X-Request-Id', randomUUID());
    res.set('Cache-Control', 'no-store');
    res.set('X-Content-Type-Options', 'nosniff');
    next();
  });
  // Better Auth must read its own request body before Express JSON parsing.
  if (auth) {
    app.all('/api/auth/{*path}', toNodeHandler(auth));
    app.get(
      '/api/account/access',
      requireRole(auth, 'customer', 'manager', 'admin'),
      (_req, res) => {
        const { id, role, active, storeId } = res.locals.user;
        res.json({ data: { id, role, active, storeId } });
      },
    );
  } else {
    app.all(['/api/auth/{*path}', '/api/account/access'], (_req, res) => {
      res.status(503).json({
        error: { code: 'AUTH_UNCONFIGURED', message: 'Authentication is not configured.' },
      });
    });
  }
  app.use(express.json({ limit: '100kb' }));
  if (auth && db) app.use('/api', catalogue(auth, db));
  app.use('/health', health);
  app.use(notFound);
  app.use(handleError);
  return app;
}
