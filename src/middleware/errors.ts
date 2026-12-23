import type { ErrorRequestHandler, RequestHandler } from 'express';

export const notFound: RequestHandler = (_req, res) => {
  res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Route not found.' } });
};

export const handleError: ErrorRequestHandler = (err, _req, res, next) => {
  if (res.headersSent) return next(err);

  const malformed =
    err instanceof SyntaxError && 'type' in err && err.type === 'entity.parse.failed';
  const tooLarge = err?.type === 'entity.too.large';
  const [status, code, message] = malformed
    ? ([400, 'INVALID_JSON', 'Invalid JSON.'] as const)
    : tooLarge
      ? ([413, 'BODY_TOO_LARGE', 'Request body too large.'] as const)
      : ([500, 'INTERNAL_ERROR', 'Service temporarily unavailable. Please try again.'] as const);

  if (status === 500) {
    console.error('Internal server error', { requestId: res.getHeader('X-Request-Id'), code });
  }
  res.status(status).json({ error: { code, message } });
};
