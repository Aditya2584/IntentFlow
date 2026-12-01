import { env } from '../config/env.js';

/**
 * Forward unmatched requests to the central error handler as 404 errors.
 */
export function notFoundHandler(req, res, next) {
  const error = new Error(`Route not found: ${req.method} ${req.originalUrl}`);
  error.statusCode = 404;
  next(error);
}

/**
 * Central Express error-handling middleware.
 */
export function errorHandler(err, req, res, _next) {
  const isMalformedJson =
    err instanceof SyntaxError && (err.status === 400 || err.statusCode === 400) && 'body' in err;

  const statusCode = isMalformedJson ? 400 : err.statusCode || err.status || 500;
  const message = isMalformedJson
    ? 'Malformed JSON in request body.'
    : err.message || 'Internal Server Error';

  if (statusCode >= 500) {
    console.error(err);
  }

  res.status(statusCode).json({
    status: 'error',
    ...(err.code && { code: err.code }),
    message,
    ...(err.details && { details: err.details }),
    ...(env.nodeEnv === 'development' && statusCode >= 500 && { stack: err.stack }),
  });
}
