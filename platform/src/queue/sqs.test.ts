import {
  DeleteMessageCommand,
  ReceiveMessageCommand,
  SendMessageCommand
} from '@aws-sdk/client-sqs';
import { describe, expect, test, vi } from 'vitest';

import { createSqsClient, sqsQueue } from './sqs';

const log = { info: vi.fn(), error: vi.fn() };
const URL = 'http://localhost:9324/000000000000/ingest';
const DLQ = 'http://localhost:9324/000000000000/ingest-dlq';

// Each queue's messages are received once; a receive finding every queue empty
// aborts the run.
function fakeClient(queues: Record<string, string[]>) {
  const controller = new AbortController();
  const deleted: string[] = [];
  const sent: unknown[] = [];
  const send = vi.fn(async (command: unknown) => {
    if (command instanceof ReceiveMessageCommand) {
      const url = command.input.QueueUrl!;
      const bodies = queues[url] ?? [];
      queues[url] = [];
      if (
        bodies.length === 0 &&
        Object.values(queues).every((q) => !q.length)
      ) {
        // Yielding, as a long poll does, lets the other queue's poll finish.
        await new Promise((resolve) => setTimeout(resolve, 0));
        controller.abort();
      }
      return {
        Messages: bodies.map((body, i) => ({
          MessageId: `${url}#${i}`,
          ReceiptHandle: `${body}-receipt`,
          Body: body
        }))
      };
    }
    if (command instanceof DeleteMessageCommand) {
      deleted.push(command.input.ReceiptHandle!);
    } else if (command instanceof SendMessageCommand) {
      sent.push(command.input);
    }
    return {};
  });
  return { client: { send }, controller, deleted, sent };
}

describe('sqsQueue', () => {
  test('sends to its queue', async () => {
    const { client, sent } = fakeClient({});
    await sqsQueue({ client, url: URL, log }).send('{"trace":1}');
    expect(sent).toEqual([{ QueueUrl: URL, MessageBody: '{"trace":1}' }]);
  });

  test('deletes what it handles, and leaves what fails for SQS to retry', async () => {
    const { client, controller, deleted } = fakeClient({ [URL]: ['a', 'b'] });
    const handle = vi.fn(async (body: string) => {
      if (body === 'b') {
        throw new Error('database down');
      }
    });

    await sqsQueue({ client, url: URL, log }).consume(
      { handle, deadLetter: vi.fn() },
      { signal: controller.signal }
    );

    expect(handle.mock.calls).toEqual([['a'], ['b']]);
    expect(deleted).toEqual(['a-receipt']);
  });

  test('stops after the message under way when stopped mid-batch', async () => {
    const { client, controller, deleted } = fakeClient({
      [URL]: ['a', 'b', 'c']
    });
    const handle = vi.fn(async (body: string) => {
      if (body === 'a') {
        controller.abort();
      }
    });

    await sqsQueue({ client, url: URL, log }).consume(
      { handle, deadLetter: vi.fn() },
      { signal: controller.signal }
    );

    expect(handle.mock.calls).toEqual([['a']]);
    expect(deleted).toEqual(['a-receipt']);
  });

  test('carries on when a handled message cannot be deleted', async () => {
    const { client, controller } = fakeClient({ [URL]: ['a', 'b'] });
    const send = client.send.getMockImplementation()!;
    client.send.mockImplementation(async (command: unknown) => {
      if (command instanceof DeleteMessageCommand) {
        throw new Error('throttled');
      }
      return send(command);
    });
    const handle = vi.fn(async () => {});

    await sqsQueue({ client, url: URL, log }).consume(
      { handle, deadLetter: vi.fn() },
      { signal: controller.signal }
    );

    expect(handle.mock.calls).toEqual([['a'], ['b']]);
    expect(log.error).toHaveBeenCalledWith(
      `Couldn't delete handled message ${URL}#0`,
      expect.anything()
    );
  });

  test('dead-letters what its redrive policy moved to the dead-letter queue', async () => {
    const { client, controller, deleted } = fakeClient({
      [URL]: [],
      [DLQ]: ['poison']
    });
    const deadLetter = vi.fn(async () => {});

    await sqsQueue({ client, url: URL, deadLetterUrl: DLQ, log }).consume(
      { handle: vi.fn(), deadLetter },
      { signal: controller.signal }
    );

    expect(deadLetter).toHaveBeenCalledWith('poison');
    expect(deleted).toEqual(['poison-receipt']);
  });
});

describe('createSqsClient', () => {
  test('points at SQS_ENDPOINT with the credentials there are', async () => {
    const client = createSqsClient({
      SQS_ENDPOINT: 'http://localhost:9324',
      S3_ACCESS_KEY_ID: 'admin',
      S3_SECRET_ACCESS_KEY: 'password'
    });
    const endpoint = await client.config.endpoint?.();
    expect(endpoint?.hostname).toBe('localhost');
    expect(await client.config.region()).toBe('us-east-1');
    expect((await client.config.credentials()).accessKeyId).toBe('admin');
  });
});
