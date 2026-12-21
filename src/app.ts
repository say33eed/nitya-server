import express from 'express';
import { randomUUID } from 'node:crypto';
import { handleError, notFound } from './middleware/errors.ts';
import { health } from './routes/health.ts';

export function createApp() {
  const app = express();
  app.disable('x-powered-by');
  app.use((_req, res, next) => {
    res.set('X-Request-Id', randomUUID());
    res.set('Cache-Control', 'no-store');
    res.set('X-Content-Type-Options', 'nosniff');
    next();
  });
  app.use(express.json({ limit: '100kb' }));
  app.use('/health', health);
  app.use(notFound);
  app.use(handleError);
  return app;
}
