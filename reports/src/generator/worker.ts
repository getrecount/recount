// The report worker Lambda. Runs every minute and on Generate. Only one runs
// per lane: an invocation that finds another running exits at once. A second
// schedule invokes it with { lane: 'exports' }.

import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import { createS3Client } from 'platform/s3';

import { runWorker, withWorkerLock, type Lane } from './queue';
import { s3Store } from './store';

// Fails at once, naming the variable, rather than deep in a render.
function env(name: string): string {
  const value = process.env[name];
  if (!value) {
    throw new Error(`${name} is not set`);
  }
  return value;
}

export const handler = async (
  event: { lane?: Lane } | null | undefined,
  context: { getRemainingTimeInMillis(): number }
) => {
  const lane: Lane = event?.lane === 'exports' ? 'exports' : 'summaries';
  const bucket = env('ASSETS_BUCKET');
  const appUrl = env('DASHBOARD_URL');
  const pool = new Pool({
    connectionString: env('DATABASE_URL'),
    ssl: { rejectUnauthorized: false },
    // One for the worker lock, the rest for generating one report at a time.
    max: 3
  });
  // In AWS, the same region as the bucket, so the default provider chain finds it.
  const s3 = createS3Client();
  try {
    const counts = await withWorkerLock(
      pool,
      () =>
        runWorker(
          {
            db: drizzle(pool),
            s3,
            store: s3Store(s3, bucket),
            bucket,
            appUrl
          },
          () => context.getRemainingTimeInMillis(),
          lane
        ),
      lane
    );
    if (counts === 'busy') {
      console.log(`Another report worker is running the ${lane} lane`);
    } else if (Object.values(counts).some((n) => n > 0)) {
      console.log(
        `Reports: ${counts.scheduled} scheduled, ${counts.complete} complete, ${counts.failed} failed, ${counts.retrying} to retry, ${counts.emails} emails queued`
      );
    }
  } finally {
    await pool.end();
  }
};
