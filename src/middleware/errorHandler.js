import { ZodError } from 'zod';
import { env } from '../config/env.js';

export class HttpError extends Error {
  constructor(statusCode, message, code = 'ERROR', details = null) {
    super(message);
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
  }
}

export function notFoundHandler(req, res) {
  res.status(404).json({
    success: false,
    code: 'NOT_FOUND',
    message: `Route not found: ${req.method} ${req.originalUrl}`,
  });
}

export function errorHandler(err, req, res, _next) {
  if (err instanceof ZodError) {
    const fieldErrors = err.issues.map((issue) => ({
      path: issue.path.join('.'),
      message: issue.message,
    }));
    return res.status(400).json({
      success: false,
      code: 'VALIDATION_ERROR',
      message: fieldErrors[0]?.message || 'Invalid request data.',
      errors: fieldErrors,
    });
  }

  if (err?.code === 11000) {
    return res.status(409).json({
      success: false,
      code: 'DUPLICATE_CONFLICT',
      message: 'A conflicting record or confirmed booking already exists for this time slot.',
    });
  }

  const statusCode = Number(err?.statusCode || err?.status) || 500;
  const message =
    statusCode >= 500 && env.isProd
      ? 'An unexpected server error occurred. Please try again.'
      : err?.message || 'Internal server error.';

  if (statusCode >= 500) {
    console.error('[CareSync API Error]', err);
  }

  return res.status(statusCode).json({
    success: false,
    code: err?.code || (statusCode >= 500 ? 'INTERNAL_ERROR' : 'REQUEST_ERROR'),
    message,
    ...(err?.details ? { details: err.details } : {}),
  });
}
