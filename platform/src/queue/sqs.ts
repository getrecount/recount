import {
  DeleteMessageCommand,
  ReceiveMessageCommand,
  SendMessageCommand,
  SQSClient,
  type Message
} from '@aws-sdk/client-sqs';

import { setting, type Env } from '../env';
import type { Logger } from '../log';
import { timerWakeup } from '../wait';
import type { ConsumeHandlers, MessageHandler, Queue } from './types';

// SQS, or an SQS-compatible queue (ElasticMQ locally) at SQS_ENDPOINT.
export function createSqsClient(env: Env = process.env): SQSClient {
  const region = setting(env, 'AWS_REGION');
  const endpoint = setting(env, 'SQS_ENDPOINT');
  if (!endpoint) {
    return new SQSClient(region ? { region } : {});
  }
  // ElasticMQ takes any credentials, but the SDK won't sign without some.
  const accessKeyId =
    setting(env, 'SQS_ACCESS_KEY_ID') ?? setting(env, 'S3_ACCESS_KEY_ID');
  const secretAccessKey =
    setting(env, 'SQS_SECRET_ACCESS_KEY') ??
    setting(env, 'S3_SECRET_ACCESS_KEY');
  return new SQSClient({
    endpoint,
    region: region ?? 'us-east-1',
    ...(accessKeyId && secretAccessKey
      ? { credentials: { accessKeyId, secretAccessKey } }
      : {})
  });
}

// After the queue couldn't be reached.
const RECEIVE_RETRY_MS = 5000;

// The redrive policy dead-letters to deadLetterUrl, which consume also drains.
export function sqsQueue({
  client,
  url,
  deadLetterUrl,
  log = console
}: {
  client: Pick<SQSClient, 'send'>;
  url: string;
  deadLetterUrl?: string;
  log?: Logger;
}): Queue {
  // A failed message is left to be redelivered or dead-lettered by the redrive
  // policy.
  async function poll(
    queueUrl: string,
    handle: MessageHandler,
    signal: AbortSignal
  ): Promise<void> {
    while (!signal.aborted) {
      let messages: Message[];
      try {
        const received = await client.send(
          new ReceiveMessageCommand({
            QueueUrl: queueUrl,
            MaxNumberOfMessages: 10,
            WaitTimeSeconds: 20
          }),
          { abortSignal: signal }
        );
        messages = received.Messages ?? [];
      } catch (err) {
        if (signal.aborted) {
          return;
        }
        log.error(`Receiving from ${queueUrl} failed`, { err });
        await timerWakeup.wait(queueUrl, RECEIVE_RETRY_MS, signal);
        continue;
      }
      for (const message of messages) {
        if (signal.aborted) {
          return;
        }
        try {
          await handle(message.Body ?? '');
        } catch (err) {
          log.error(`Message ${message.MessageId} failed`, { err });
          continue;
        }
        try {
          await client.send(
            new DeleteMessageCommand({
              QueueUrl: queueUrl,
              ReceiptHandle: message.ReceiptHandle
            })
          );
        } catch (err) {
          // Redelivered once its visibility timeout passes (at-least-once).
          log.error(`Couldn't delete handled message ${message.MessageId}`, {
            err
          });
        }
      }
    }
  }

  return {
    async send(body) {
      await client.send(
        new SendMessageCommand({ QueueUrl: url, MessageBody: body })
      );
    },

    async consume({ handle, deadLetter }: ConsumeHandlers, { signal }) {
      if (!deadLetterUrl) {
        log.info(
          `No dead-letter queue given for ${url}: what it dead-letters is left there`
        );
      }
      await Promise.all([
        poll(url, handle, signal),
        deadLetterUrl ? poll(deadLetterUrl, deadLetter, signal) : undefined
      ]);
    }
  };
}
