import type { ConsumeHandlers } from 'platform/queue';

import {
  createIngestFunctions,
  parseIngestQueueMessage,
  type DbInstance
} from './ingest';
import { recordIngestFailure } from './ingestFailures';
import { computeExpiry } from './retention';

// Shared by the Lambda and the worker so they can't drift. Takes its db since
// the Lambda has its own connection-capped pool.
export function createIngestHandlers(db: DbInstance): ConsumeHandlers {
  const { persistIngestedTrace } = createIngestFunctions(db);
  return {
    async handle(body) {
      const message = parseIngestQueueMessage(body);
      if (message.kind === 'trace') {
        await persistIngestedTrace(
          message.body,
          message.ctx,
          { traceId: message.traceId, spanIds: message.spanIds },
          message.dateCreated
        );
      } else {
        await recordIngestFailure(db, {
          projectId: message.projectId,
          traceName: message.traceName,
          errors: message.errors,
          sandbox: message.sandbox,
          dateExpires: message.dateExpires
        });
      }
    },

    // After repeated failures: record a permanent ingest failure rather than
    // dropping it silently.
    async deadLetter(body) {
      const message = parseIngestQueueMessage(body);
      if (message.kind === 'trace') {
        await recordIngestFailure(db, {
          projectId: message.ctx.projectId,
          traceName: message.body.name,
          errors: [
            {
              path: '(queue)',
              message: 'Ingest failed after repeated attempts'
            }
          ],
          sandbox: message.ctx.sandbox,
          dateExpires: computeExpiry('7d')
        });
      } else {
        await recordIngestFailure(db, {
          projectId: message.projectId,
          traceName: message.traceName,
          errors: message.errors,
          sandbox: message.sandbox,
          dateExpires: message.dateExpires
        });
      }
    }
  };
}
