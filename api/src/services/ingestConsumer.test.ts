// Storing traces and recording failures are stubbed; messages are parsed for real.

import { beforeEach, describe, expect, test, vi } from 'vitest';

import type { DbInstance, IngestQueueMessage } from './ingest';

const persistIngestedTrace = vi.hoisted(() => vi.fn(async () => ({})));
vi.mock('./ingest', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./ingest')>()),
  createIngestFunctions: () => ({ persistIngestedTrace })
}));
const recordIngestFailure = vi.hoisted(() => vi.fn(async () => {}));
vi.mock('./ingestFailures', () => ({ recordIngestFailure }));

const { createIngestHandlers } = await import('./ingestConsumer');

const db = {} as DbInstance;
const { handle, deadLetter } = createIngestHandlers(db);

const dateCreated = new Date('2026-12-19T01:00:00Z');
const trace = {
  kind: 'trace',
  traceId: 'trace-1',
  spanIds: ['span-1'],
  dateCreated,
  body: { name: 'checkout' },
  ctx: { projectId: 'project-1', sandbox: true }
} as unknown as IngestQueueMessage;

const failure: IngestQueueMessage = {
  kind: 'failure',
  projectId: 'project-1',
  traceName: 'checkout',
  errors: [{ path: 'spans', message: 'Required' }],
  sandbox: false,
  dateExpires: new Date('2026-12-26T00:00:00Z')
};

// As it comes off the queue: JSON, its dates strings.
const body = (message: IngestQueueMessage) => JSON.stringify(message);

beforeEach(() => {
  vi.clearAllMocks();
});

describe('handle', () => {
  test('stores a trace, its dates revived', async () => {
    await handle(body(trace));

    expect(persistIngestedTrace).toHaveBeenCalledWith(
      { name: 'checkout' },
      { projectId: 'project-1', sandbox: true },
      { traceId: 'trace-1', spanIds: ['span-1'] },
      dateCreated
    );
    expect(recordIngestFailure).not.toHaveBeenCalled();
  });

  test('records a validation failure', async () => {
    await handle(body(failure));

    expect(recordIngestFailure).toHaveBeenCalledWith(db, {
      projectId: 'project-1',
      traceName: 'checkout',
      errors: [{ path: 'spans', message: 'Required' }],
      sandbox: false,
      dateExpires: new Date('2026-12-26T00:00:00Z')
    });
  });

  test('throws when storing fails, so the message is retried', async () => {
    persistIngestedTrace.mockRejectedValueOnce(new Error('database down'));
    await expect(handle(body(trace))).rejects.toThrow('database down');
  });
});

describe('deadLetter', () => {
  test('records a trace that kept failing as an ingest failure', async () => {
    await deadLetter(body(trace));

    expect(persistIngestedTrace).not.toHaveBeenCalled();
    expect(recordIngestFailure).toHaveBeenCalledWith(db, {
      projectId: 'project-1',
      traceName: 'checkout',
      errors: [
        { path: '(queue)', message: 'Ingest failed after repeated attempts' }
      ],
      sandbox: true,
      dateExpires: expect.any(Date)
    });
  });

  test('records a validation failure as it was', async () => {
    await deadLetter(body(failure));

    expect(recordIngestFailure).toHaveBeenCalledWith(
      db,
      expect.objectContaining({
        errors: [{ path: 'spans', message: 'Required' }],
        dateExpires: new Date('2026-12-26T00:00:00Z')
      })
    );
  });
});
