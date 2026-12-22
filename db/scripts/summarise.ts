// Runs summarise outside Lambda: locally, or as a one-off backfill.
//
//   pnpm --filter db summarise                        # same as the hourly run
//   pnpm --filter db summarise --since 2026-01-01     # backfill from a date
//   pnpm --filter db summarise --since 2026-01-01 --project <id>
//   pnpm --filter db summarise --since 2026-01-01 --pause 500
//
// --pause (ms between days) spares database CPU credits on long backfills.
// Final days are skipped, so re-running is safe.
import { parseArgs } from 'node:util';
import { setTimeout as sleep } from 'node:timers/promises';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';

import { findDueDays, rollupProjectDay } from '../src/rollups';

const { values } = parseArgs({
  options: {
    since: { type: 'string' },
    project: { type: 'string' },
    pause: { type: 'string', default: '0' }
  }
});

if (values.since && !/^\d{4}-\d{2}-\d{2}$/.test(values.since)) {
  throw new Error('--since must be a YYYY-MM-DD date');
}
const pauseMs = Number(values.pause);
if (!Number.isInteger(pauseMs) || pauseMs < 0) {
  throw new Error('--pause must be a whole number of milliseconds');
}

const pool = new Pool({ connectionString: process.env.DATABASE_URL! });
const db = drizzle(pool);

try {
  const due = await findDueDays(db, {
    since: values.since,
    project: values.project
  });
  console.log(`${due.length} project-days to roll up`);
  let additive = 0;
  for (const [i, day] of due.entries()) {
    const result = await rollupProjectDay(db, day);
    if (result.mode === 'additive') {
      additive++;
    }
    if ((i + 1) % 50 === 0 || i === due.length - 1) {
      console.log(
        `  ${i + 1}/${due.length} (latest: ${day.project} ${day.date})`
      );
    }
    if (pauseMs && i < due.length - 1) {
      await sleep(pauseMs);
    }
  }
  if (additive) {
    console.log(
      `${additive} days were re-rolled additively (traces already purged)`
    );
  }
} finally {
  await pool.end();
}
