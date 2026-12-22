// Deleting stored files, against PGlite with an in-memory S3.

import assert from 'node:assert/strict';
import path from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, it } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { eq } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';

import {
  queueFileDeletions,
  removeMarkedReports,
  runPendingDeletions
} from './deletions';
import {
  pendingDeletions,
  projects,
  reports,
  reportScheduleSkips,
  reportTemplateVersions,
  reportTemplates,
  teams,
  users
} from './schema';
import { MemoryS3 } from './testFixtures';

let client: PGlite;
let db: ReturnType<typeof drizzle>;

beforeAll(async () => {
  client = new PGlite();
  db = drizzle(client);
  await migrate(db, {
    migrationsFolder: path.join(import.meta.dirname, '../drizzle')
  });
});

afterAll(async () => {
  await client.close();
});

beforeEach(async () => {
  await db.delete(pendingDeletions);
});

const pending = async () =>
  (await db.select().from(pendingDeletions)).map((d) => d.path).sort();

const settle = () =>
  db
    .update(pendingDeletions)
    .set({ dateCreated: new Date(Date.now() - 2 * 60 * 60 * 1000) });

function storeWith(...keys: string[]) {
  const s3 = new MemoryS3();
  for (const key of keys) {
    s3.objects.set(key, Buffer.from('x'));
  }
  return s3;
}

describe('runPendingDeletions', () => {
  it('deletes what is under each path, and nothing else', async () => {
    const s3 = storeWith(
      'reports/a/1/x.pdf',
      'reports/a/2/y.pdf',
      'reports/b/z'
    );
    await queueFileDeletions(db, ['reports/a/']);
    await settle();

    assert.equal(await runPendingDeletions(db, s3, 'assets'), 1);
    assert.deepEqual([...s3.objects.keys()], ['reports/b/z']);
    assert.deepEqual(await pending(), []);
  });

  it('keeps a recent path, for files still being written when it was queued', async () => {
    const s3 = storeWith('reports/a/x.pdf');
    await queueFileDeletions(db, ['reports/a/']);
    assert.equal(await runPendingDeletions(db, s3, 'assets'), 0);
    assert.equal(s3.objects.size, 0);

    s3.objects.set('reports/a/late.pdf', Buffer.from('x'));
    await settle();
    assert.equal(await runPendingDeletions(db, s3, 'assets'), 1);
    assert.equal(s3.objects.size, 0);
  });

  it('leaves the rest for the next run when out of time', async () => {
    const s3 = storeWith('reports/a/x.pdf');
    await queueFileDeletions(db, ['reports/a/']);
    await settle();
    assert.equal(await runPendingDeletions(db, s3, 'assets', new Date()), 0);
    assert.equal(s3.objects.size, 1);
    assert.deepEqual(await pending(), ['reports/a/']);
  });

  for (const how of ['throw', 'report'] as const) {
    it(`tries again next run when storage fails (${how})`, async () => {
      const s3 = storeWith('reports/a/x.pdf');
      await queueFileDeletions(db, ['reports/a/', 'reports/empty/']);
      await settle();

      s3.failDeletes = how;
      await assert.rejects(
        runPendingDeletions(db, s3, 'assets'),
        /1 path\(s\) not deleted/
      );
      // The one that could be done was.
      assert.deepEqual(await pending(), ['reports/a/']);

      s3.failDeletes = null;
      assert.equal(await runPendingDeletions(db, s3, 'assets'), 1);
      assert.equal(s3.objects.size, 0);
    });
  }
});

describe('removeMarkedReports', () => {
  it('removes reports an earlier version marked deleted, and only those', async () => {
    const [user] = await db
      .insert(users)
      .values({ firstName: 'A', lastName: 'L', email: 'ada@example.com' })
      .returning();
    const [team] = await db
      .insert(teams)
      .values({ slug: 'team', name: 'Team', owner: user.id })
      .returning();
    const [project] = await db
      .insert(projects)
      .values({ slug: 'project', name: 'Project', team: team.id })
      .returning();
    const [template] = await db
      .insert(reportTemplates)
      .values({ project: project.id, name: 'Monthly health' })
      .returning();
    await db
      .insert(reportTemplateVersions)
      .values({ template: template.id, version: 1, definition: {} });
    const seed = async (periodStart: Date, dateDeleted: Date | null) => {
      const [report] = await db
        .insert(reports)
        .values({
          project: project.id,
          template: template.id,
          templateVersion: 1,
          status: 'complete',
          scheduled: true,
          periodStart,
          periodEnd: new Date('2026-11-01T00:00:00Z'),
          timezone: 'UTC',
          resolvedFilter: {},
          final: true,
          dateDeleted
        })
        .returning();
      return report;
    };
    const marked = await seed(new Date('2026-09-01T00:00:00Z'), new Date());
    const kept = await seed(new Date('2026-10-01T00:00:00Z'), null);

    await removeMarkedReports(db);

    const left = await db
      .select({ id: reports.id })
      .from(reports)
      .where(eq(reports.project, project.id));
    assert.deepEqual(left, [{ id: kept.id }]);
    assert.deepEqual(await pending(), [`reports/${project.id}/${marked.id}/`]);
    // So the scheduler doesn't send it again.
    const [skip] = await db.select().from(reportScheduleSkips);
    assert.deepEqual(skip.periodStart, marked.periodStart);
  });
});
