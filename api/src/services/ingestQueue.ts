import { createQueue, type Queue } from 'platform/queue';

import type { IngestQueueMessage } from './ingest';
import logger from './logger';

// SQS when INGEST_QUEUE_URL is set (dead-lettering to INGEST_DLQ_URL),
// otherwise Postgres. Lazy, so importing this (as the error
// handler does) connects to nothing.
let queue: Promise<Queue> | undefined;

export function getIngestQueue(): Promise<Queue> {
  queue ??= import('./database').then(({ pool }) =>
    createQueue({
      name: 'ingest',
      sqs: {
        url: process.env.INGEST_QUEUE_URL,
        deadLetterUrl: process.env.INGEST_DLQ_URL
      },
      db: pool,
      log: logger
    })
  );
  return queue;
}

export async function enqueueIngestMessage(
  message: IngestQueueMessage
): Promise<void> {
  const ingestQueue = await getIngestQueue();
  await ingestQueue.send(JSON.stringify(message));
}
