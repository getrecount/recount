import { choice, type Env } from '../env';
import type { Logger } from '../log';
import type { Queryable } from '../postgres/types';
import { postgresQueue } from './postgres';
import { createSqsClient, sqsQueue } from './sqs';
import type { Queue } from './types';

export { QUEUE_CHANNEL, postgresQueue } from './postgres';
export { createSqsClient, sqsQueue } from './sqs';
export {
  MAX_RECEIVES,
  type ConsumeHandlers,
  type ConsumeOptions,
  type MessageHandler,
  type Queue
} from './types';

// By QUEUE:
//
//   sqs        SQS, or ElasticMQ locally at SQS_ENDPOINT.
//   postgres   The queue_messages table.
//
// Defaults to sqs when the queue has a URL, else postgres.
export const QUEUES = ['sqs', 'postgres'] as const;
export type QueueKind = (typeof QUEUES)[number];

export function queueKind(
  sqsUrl: string | undefined,
  env: Env = process.env
): QueueKind {
  return choice(env, 'QUEUE', QUEUES, sqsUrl ? 'sqs' : 'postgres');
}

export type CreateQueueOptions = {
  name: string;
  sqs: { url?: string; deadLetterUrl?: string };
  db: Queryable;
  log?: Logger;
};

export function createQueue(
  { name, sqs, db, log }: CreateQueueOptions,
  env: Env = process.env
): Queue {
  if (queueKind(sqs.url, env) === 'postgres') {
    return postgresQueue({ db, name, log });
  }
  if (!sqs.url) {
    throw new Error(`QUEUE is sqs, but the ${name} queue has no SQS URL`);
  }
  return sqsQueue({
    client: createSqsClient(env),
    url: sqs.url,
    deadLetterUrl: sqs.deadLetterUrl || undefined,
    log
  });
}
