import { eq, desc, count, gt, and } from 'drizzle-orm';
import { ingestFailures } from 'db';

import db from './database';
import type { DbInstance } from './ingest';
import { recordRejectedTrace } from './issueRecorder';
import { buildPaginationMeta } from '../utils/buildSuccessResponse';

const PAGE_SIZE = 20;

type ValidationError = {
  path: string;
  message: string;
};

type RecordFailureInput = {
  projectId: string;
  traceName: string | null;
  errors: ValidationError[];
  sandbox: boolean;
  dateExpires: Date;
};

// Takes the db explicitly so the ingest Lambda can pass its own capped pool.
export async function recordIngestFailure(
  dbInstance: DbInstance,
  input: RecordFailureInput
) {
  await dbInstance.transaction(async (tx) => {
    await tx.insert(ingestFailures).values({
      project: input.projectId,
      traceName: input.traceName,
      errors: input.errors,
      sandbox: input.sandbox,
      dateExpires: input.dateExpires
    });
    if (!input.sandbox) {
      await recordRejectedTrace(
        tx,
        input.projectId,
        input.traceName,
        new Date()
      );
    }
  });
}

export async function getIngestFailures(projectId: string, page: number) {
  const offset = (page - 1) * PAGE_SIZE;
  const where = and(
    eq(ingestFailures.project, projectId),
    gt(ingestFailures.dateExpires, new Date())
  );

  const [rows, [{ value: total }]] = await Promise.all([
    db
      .select()
      .from(ingestFailures)
      .where(where)
      .orderBy(desc(ingestFailures.dateCreated))
      .limit(PAGE_SIZE)
      .offset(offset),
    db.select({ value: count() }).from(ingestFailures).where(where)
  ]);

  return {
    data: rows,
    meta: buildPaginationMeta(Number(total), page, PAGE_SIZE)
  };
}
