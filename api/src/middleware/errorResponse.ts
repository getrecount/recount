import { STATUS_CODES } from 'node:http';

import { type NextFunction, type Request, type Response } from 'express';
import { ZodError } from 'zod';

import ApiError from '@/ApiError';
import logger from '@/services/logger';
import { enqueueIngestMessage } from '@/services/ingestQueue';
import requestErrorStatus from '@/utils/requestErrorStatus';
import scrubUrl from '@/utils/scrubUrl';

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
  const requestStatus = requestErrorStatus(err);
  if (requestStatus === 413) {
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
  if (requestStatus !== null) {
    // Not `err` itself: body-parser puts the whole body on it, and quotes it in
    // the message.
    logger.warn('Rejected unreadable request', {
      path: scrubUrl(req.originalUrl),
      status: requestStatus,
      reason: (err as Error & { type?: string }).type ?? err.name
    });
    res.status(requestStatus).send({
      error: {
        status: requestStatus,
        message:
          requestStatus === 400 ? 'Bad request' : STATUS_CODES[requestStatus]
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
