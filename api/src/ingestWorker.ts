import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from 'db';

import { createIngestHandlers } from './services/ingestConsumer';

// Ingest queue and DLQ Lambda handlers. Without Lambdas, worker.ts consumes it.

type SqsEvent = { Records: { messageId: string; body: string }[] };
type BatchItemFailures = { batchItemFailures: { itemIdentifier: string }[] };

function connect() {
  const pool = new Pool({
    connectionString: process.env.DATABASE_URL!,
    ssl: { rejectUnauthorized: false },
    // Each invocation runs sequentially, so it needs far fewer than pg's
    // default of 10.
    max: 2
  });
  return { pool, db: drizzle(pool, { schema }) };
}

// Reports per-record failures: a throw would redrive the whole batch,
// including messages already persisted.
export const handler = async (event: SqsEvent): Promise<BatchItemFailures> => {
  const { pool, db } = connect();
  const { handle } = createIngestHandlers(db);
  const batchItemFailures: { itemIdentifier: string }[] = [];
  try {
    for (const record of event.Records) {
      try {
        await handle(record.body);
      } catch (err) {
        console.error(`Ingest record ${record.messageId} failed`, err);
        batchItemFailures.push({ itemIdentifier: record.messageId });
      }
    }
  } finally {
    await pool.end();
  }
  return { batchItemFailures };
};

export const handleDlq = async (event: SqsEvent) => {
  const { pool, db } = connect();
  const { deadLetter } = createIngestHandlers(db);
  try {
    for (const record of event.Records) {
      await deadLetter(record.body);
    }
  } finally {
    await pool.end();
  }
};
