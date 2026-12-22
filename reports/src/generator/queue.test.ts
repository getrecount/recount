// Against a real Postgres (PGlite), so FOR UPDATE SKIP LOCKED and the lease
// are exercised, not stubbed.

import assert from 'node:assert/strict';
import path from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, it } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { eq, sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';

import {
  projects,
  reportTemplateVersions,
  reportTemplates,
  reports,
  teams,
  users,
  type Db
} from 'db';
import { insertPortals } from 'db/testFixtures';
import { defaultTemplate } from '../engine/defaults';
import {
  LEASE_MS,
  MAX_ATTEMPTS,
  STOP_WITH_MS_LEFT,
  claimNextReport,
  recordFailedAttempt,
  runDueReports,
  withWorkerLock
} from './queue';

const teamOf = (project: string) =>
  sql<string>`(select team from projects where id = ${project})`;

const NOW = new Date('2026-10-01T06:00:00Z');
const MINUTE = 60_000;

let client: PGlite;
let db: Db;
let project: string;
let template: string;

beforeAll(async () => {
  client = new PGlite();
  const pg = drizzle(client);
  await migrate(pg, {
    migrationsFolder: path.join(import.meta.dirname, '../../../db/drizzle')
  });
  db = pg as unknown as Db;
  const [{ id: owner }] = await db
    .insert(users)
    .values({
      firstName: 'Ada',
      lastName: 'Admin',
      email: 'ada@example.com'
    })
    .returning({ id: users.id });
  const [{ id: team }] = await db
    .insert(teams)
    .values({ slug: 'team', name: 'Team', owner })
    .returning({ id: teams.id });
  [{ id: project }] = await db
    .insert(projects)
    .values({
      slug: 'project',
      name: 'Project',
      team,
      timezone: 'Europe/London',
      dateCreated: new Date('2026-01-01T00:00:00Z')
    })
    .returning({ id: projects.id });
  [{ id: template }] = await db
    .insert(reportTemplates)
    .values({ project, name: 'Monthly health' })
    .returning({ id: reportTemplates.id });
  await db.insert(reportTemplateVersions).values({
    template,
    version: 1,
    definition: defaultTemplate('monthly_health').definition
  });
});

afterAll(async () => {
  await client.close();
});

beforeEach(async () => {
  await db.delete(reports);
});

// A pending report for September, created `ago` before NOW.
async function queue(
  opts: {
    ago?: number;
    attempts?: number;
    nextAttemptAt?: Date | null;
    portal?: string;
    scheduled?: boolean;
  } = {}
) {
  const [row] = await db
    .insert(reports)
    .values({
      project,
      template,
      templateVersion: 1,
      portal: opts.portal ?? null,
      scheduled: opts.scheduled ?? false,
      periodStart: new Date('2026-08-31T23:00:00Z'),
      periodEnd: new Date('2026-09-30T23:00:00Z'),
      timezone: 'Europe/London',
      resolvedFilter: {},
      final: false,
      attempts: opts.attempts ?? 0,
      nextAttemptAt: opts.nextAttemptAt ?? null,
      dateCreated: new Date(NOW.getTime() - (opts.ago ?? 0))
    })
    .returning({ id: reports.id });
  return row.id;
}

async function row(id: string) {
  const [r] = await db.select().from(reports).where(eq(reports.id, id));
  return r;
}

describe('claimNextReport', () => {
  it('claims the oldest due report, counting the attempt and leasing it', async () => {
    const newer = await queue({ ago: MINUTE });
    const older = await queue({ ago: 2 * MINUTE });

    assert.deepEqual(await claimNextReport(db, NOW), {
      id: older,
      attempts: 1
    });
    const claimed = await row(older);
    assert.equal(claimed.nextAttemptAt?.getTime(), NOW.getTime() + LEASE_MS);
    // Leased, so the next claim takes the other one.
    assert.equal((await claimNextReport(db, NOW))?.id, newer);
    assert.equal(await claimNextReport(db, NOW), null);
  });

  it('leaves reports waiting for a retry until it is due', async () => {
    const id = await queue({
      attempts: 1,
      nextAttemptAt: new Date(NOW.getTime() + MINUTE)
    });
    assert.equal(await claimNextReport(db, NOW), null);
    assert.deepEqual(
      await claimNextReport(db, new Date(NOW.getTime() + MINUTE)),
      { id, attempts: 2 }
    );
  });

  it('claims a report again when its worker died and the lease ran out', async () => {
    const id = await queue();
    await claimNextReport(db, NOW);
    const later = new Date(NOW.getTime() + LEASE_MS);
    assert.deepEqual(await claimNextReport(db, later), { id, attempts: 2 });
  });

  it('fails a report whose last attempt died', async () => {
    const id = await queue({ attempts: MAX_ATTEMPTS, nextAttemptAt: NOW });
    assert.equal(await claimNextReport(db, NOW), null);
    const r = await row(id);
    assert.equal(r.status, 'failed');
    assert.equal(
      r.errorMessage,
      'Report generation failed after repeated attempts'
    );
  });

  it('ignores reports that are no longer pending', async () => {
    const id = await queue();
    await db
      .update(reports)
      .set({ status: 'complete' })
      .where(eq(reports.id, id));
    assert.equal(await claimNextReport(db, NOW), null);
  });
});

describe('recordFailedAttempt', () => {
  it('backs off, then gives up after the last attempt', async () => {
    const id = await queue();
    await db
      .update(reports)
      .set({ errorMessage: 'S3 unavailable' })
      .where(eq(reports.id, id));

    await recordFailedAttempt(db, { id, attempts: 1 }, NOW);
    assert.equal(
      (await row(id)).nextAttemptAt?.getTime(),
      NOW.getTime() + 5 * MINUTE
    );
    await recordFailedAttempt(db, { id, attempts: 2 }, NOW);
    assert.equal(
      (await row(id)).nextAttemptAt?.getTime(),
      NOW.getTime() + 15 * MINUTE
    );
    await recordFailedAttempt(db, { id, attempts: MAX_ATTEMPTS }, NOW);
    const r = await row(id);
    assert.equal(r.status, 'failed');
    // The last attempt's error is kept, as the reason.
    assert.equal(r.errorMessage, 'S3 unavailable');
  });
});

describe('runDueReports', () => {
  const deps = () => ({
    db,
    s3: null as never,
    store: {
      async put() {
        throw new Error('nothing should be stored');
      },
      upload() {
        throw new Error('nothing should be stored');
      },
      async get() {
        throw new Error('nothing should be read');
      },
      async delete() {
        throw new Error('nothing should be deleted');
      }
    },
    bucket: 'assets',
    appUrl: 'https://app.example.com',
    now: () => NOW
  });

  it('works through every due report, one failing never stopping the rest', async () => {
    const [portal] = await insertPortals(db, {
      project,
      team: teamOf(project),
      name: 'Acme',
      slug: 'acme'
    });
    // No days rolled up: a scheduled report is retried later.
    const notReady = await queue({ ago: 2 * MINUTE, scheduled: true });
    // A portal report can't be generated yet: failed at once.
    const cannot = await queue({ ago: MINUTE, portal: portal.id });

    const counts = await runDueReports(deps(), () => Infinity);

    assert.deepEqual(counts, { complete: 0, failed: 1, retrying: 1 });
    const waiting = await row(notReady);
    assert.equal(waiting.status, 'pending');
    assert.equal(waiting.attempts, 1);
    assert.match(waiting.errorMessage ?? '', /Not rolled up yet/);
    assert.equal(waiting.nextAttemptAt?.getTime(), NOW.getTime() + 5 * MINUTE);
    assert.equal((await row(cannot)).status, 'failed');
  });

  it('claims nothing once time is short', async () => {
    const id = await queue();
    const counts = await runDueReports(deps(), () => STOP_WITH_MS_LEFT - 1);
    assert.deepEqual(counts, { complete: 0, failed: 0, retrying: 0 });
    assert.equal((await row(id)).attempts, 0);
  });
});

describe('withWorkerLock', () => {
  // PGlite as a one-connection pool; the lock itself is tested in platform.
  const pglitePool = () => ({
    async connect() {
      return {
        query: <T>(text: string, values?: unknown[]) =>
          client.query<T>(text, values),
        release() {}
      };
    }
  });

  async function lockHeld() {
    const { rows } = await client.query<{ n: number }>(
      "select count(*)::int as n from pg_locks where locktype = 'advisory'"
    );
    return rows[0].n > 0;
  }

  it('runs the work holding the lock, and releases it after', async () => {
    let heldDuring = false;
    const result = await withWorkerLock(
      pglitePool(),
      async () => {
        heldDuring = await lockHeld();
        return 'done';
      },
      'exports'
    );
    assert.equal(result, 'done');
    assert.equal(heldDuring, true);
    assert.equal(await lockHeld(), false);
  });
});
