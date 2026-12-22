// purgeExpiredReports against PGlite, with a stub S3 recording deletes.

import assert from 'node:assert/strict';
import path from 'node:path';
import { afterAll, beforeAll, describe, it } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { eq } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import type { DeleteObjectsCommand } from '@aws-sdk/client-s3';

import { purgeExpiredReports } from './purge';
import {
  projects,
  reportFiles,
  reportTemplateVersions,
  reportTemplates,
  reports,
  teams,
  users
} from './schema';

let client: PGlite;
let db: ReturnType<typeof drizzle>;
let project: string;
let template: string;

beforeAll(async () => {
  client = new PGlite();
  db = drizzle(client);
  await migrate(db, {
    migrationsFolder: path.join(import.meta.dirname, '../drizzle')
  });
  const [user] = await db
    .insert(users)
    .values({
      firstName: 'Ada',
      lastName: 'Lovelace',
      email: 'ada@example.com'
    })
    .returning({ id: users.id });
  const [team] = await db
    .insert(teams)
    .values({ slug: 'team', name: 'Team', owner: user.id })
    .returning({ id: teams.id });
  [{ id: project }] = await db
    .insert(projects)
    .values({ slug: 'project', name: 'Project', team: team.id })
    .returning({ id: projects.id });
  [{ id: template }] = await db
    .insert(reportTemplates)
    .values({ project, name: 'Monthly health' })
    .returning({ id: reportTemplates.id });
  await db
    .insert(reportTemplateVersions)
    .values({ template, version: 1, definition: {} });
});

afterAll(async () => {
  await client.close();
});

async function seedReport(dateExpires: Date | null) {
  const [row] = await db
    .insert(reports)
    .values({
      project,
      template,
      templateVersion: 1,
      status: 'complete',
      scheduled: false,
      periodStart: new Date('2026-09-01T00:00:00Z'),
      periodEnd: new Date('2026-10-01T00:00:00Z'),
      timezone: 'UTC',
      resolvedFilter: {},
      final: true,
      snapshotPath: `reports/${project}/${crypto.randomUUID()}/snapshot.json`,
      snapshotHash: 'a'.repeat(64),
      pdfPath: `reports/${project}/${crypto.randomUUID()}/report.pdf`,
      pdfHash: crypto.randomUUID(),
      dateExpires
    })
    .returning();
  return row;
}

function stubS3(failKeys: string[] = []) {
  const deleted: string[] = [];
  return {
    deleted,
    s3: {
      async send(command: DeleteObjectsCommand) {
        const keys = command.input.Delete!.Objects!.map((o) => o.Key!);
        deleted.push(...keys.filter((k) => !failKeys.includes(k)));
        return {
          Errors: failKeys
            .filter((k) => keys.includes(k))
            .map((Key) => ({ Key, Code: 'AccessDenied', Message: 'Denied' }))
        };
      }
    } as never
  };
}

async function row(id: string) {
  const [r] = await db.select().from(reports).where(eq(reports.id, id));
  return r;
}

describe('purgeExpiredReports', () => {
  it("deletes expired reports' files and keeps their rows and hashes", async () => {
    const expired = await seedReport(new Date(Date.now() - 1000));
    const current = await seedReport(new Date(Date.now() + 86_400_000));
    const forever = await seedReport(null);
    const { s3, deleted } = stubS3();

    assert.equal(await purgeExpiredReports(db, s3, 'assets'), 1);

    assert.deepEqual(
      deleted.sort(),
      [expired.pdfPath, expired.snapshotPath].sort()
    );
    const after = await row(expired.id);
    assert.equal(after.snapshotPath, null);
    assert.equal(after.pdfPath, null);
    assert.equal(after.pdfHash, expired.pdfHash);
    assert.equal(after.snapshotHash, expired.snapshotHash);
    assert.equal((await row(current.id)).pdfPath, current.pdfPath);
    assert.equal((await row(forever.id)).pdfPath, forever.pdfPath);

    // Nothing left to do on the next run.
    assert.equal(await purgeExpiredReports(db, stubS3().s3, 'assets'), 0);
  });

  it('keeps the paths of a report whose files S3 could not delete', async () => {
    const report = await seedReport(new Date(Date.now() - 1000));
    const { s3 } = stubS3([report.pdfPath!]);

    assert.equal(await purgeExpiredReports(db, s3, 'assets'), 0);
    assert.equal((await row(report.id)).pdfPath, report.pdfPath);

    // Tried again next run.
    assert.equal(await purgeExpiredReports(db, stubS3().s3, 'assets'), 1);
    assert.equal((await row(report.id)).pdfPath, null);
  });

  it("deletes a deleted report's files that S3 couldn't delete at the time", async () => {
    const report = await seedReport(new Date(Date.now() + 86_400_000));
    await db
      .update(reports)
      .set({ dateDeleted: new Date() })
      .where(eq(reports.id, report.id));
    const { s3, deleted } = stubS3();

    assert.equal(await purgeExpiredReports(db, s3, 'assets'), 1);
    assert.deepEqual(
      deleted.sort(),
      [report.pdfPath, report.snapshotPath].sort()
    );
    assert.equal((await row(report.id)).pdfPath, null);
  });

  it("deletes an expired report's CSVs even when its snapshot delete throws", async () => {
    const report = await seedReport(new Date(Date.now() - 1000));
    const [file] = await db
      .insert(reportFiles)
      .values({
        report: report.id,
        kind: 'csv',
        path: `reports/${project}/${report.id}/records.csv`,
        sha256: 'b'.repeat(64),
        bytes: 10
      })
      .returning();
    const deleted: string[] = [];
    const s3 = {
      async send(command: DeleteObjectsCommand) {
        const keys = command.input.Delete!.Objects!.map((o) => o.Key!);
        if (keys.includes(report.pdfPath!)) {
          throw new Error('SlowDown');
        }
        deleted.push(...keys);
        return { Errors: [] };
      }
    } as never;

    try {
      await assert.rejects(purgeExpiredReports(db, s3, 'assets'), /SlowDown/);
      assert.deepEqual(deleted, [file.path]);
      const [after] = await db
        .select()
        .from(reportFiles)
        .where(eq(reportFiles.id, file.id));
      assert.equal(after.path, null);
    } finally {
      await db.delete(reportFiles).where(eq(reportFiles.id, file.id));
      await db.update(reports).set({ snapshotPath: null, pdfPath: null });
    }
  });
});
