import { type NextFunction, type Request, type Response } from 'express';
import { ZodError } from 'zod';

import ApiError from '@/ApiError';
import logger from '@/services/logger';
import { enqueueIngestMessage } from '@/services/ingestQueue';
import scrubUrl from '@/utils/scrubUrl';

// body-parser throws this rather than an ApiError (as does checkQuota), so
// it needs its own check to avoid a 500.
function isPayloadTooLargeError(err: Error): boolean {
  const { type, status } = err as Error & { type?: string; status?: number };
  return type === 'entity.too.large' || status === 413;
}

export default function errorResponse(
  err: Error,
  req: Request,
  res: Response,
  _next: NextFunction
) {
  if (err instanceof ZodError) {
    res.status(400).send({
      error: {
        status: 400,
        message: 'Bad request'
      }
    });
    return;
  }
  if (isPayloadTooLargeError(err)) {
    // Set even on a 413: authApiKey runs before the body parser.
    if (req.recountProject?.id) {
      const dateExpires = new Date();
      dateExpires.setDate(dateExpires.getDate() + 7);
      enqueueIngestMessage({
        kind: 'failure',
        projectId: req.recountProject.id,
        traceName: null,
        errors: [{ path: '(root)', message: 'Payload too large' }],
        sandbox: req.recountSandbox ?? false,
        dateExpires
      }).catch((e: unknown) => {
        logger.warn('Failed to enqueue ingest failure', { err: e });
      });
    }
    logger.warn('Rejected oversized request body', {
      path: scrubUrl(req.originalUrl),
      project: req.recountProject?.id
    });
    res.status(413).send({
      error: {
        status: 413,
        message: 'Payload too large'
      }
    });
    return;
  }
  if (err instanceof ApiError) {
    res.status(err.status).send({
      error: {
        status: err.status,
        message: err.message
      }
    });
    return;
  }
  if (process.env.NODE_ENV !== 'test') {
    logger.error('Unhandled error', {
      requestId: res.locals.requestId,
      err
    });
  }
  res.status(500).send({
    error: {
      status: 500,
      message: 'Server error'
    }
  });
}
