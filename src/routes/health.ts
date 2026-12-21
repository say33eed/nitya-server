import { Router } from 'express';

export const health = Router();

health.get(['/', '/live', '/ready'], (_req, res) => {
  // No external dependencies yet. Add a bounded Atlas check to readiness in M2.
  res.json({ data: { service: 'nitya-server', status: 'ok' } });
});
