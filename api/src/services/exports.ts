import { and, count, eq, gt, isNull, sql } from 'drizzle-orm';
import { reportFiles, reports } from 'db';
import {
  insertExport,
  prepareExport,
  ReportCannotGenerate,
  type ExportDefinition
} from 'reports';

import ApiError from '@/ApiError';
import db from './database';
import logger from './logger';
import { nudgeReportWorker } from './reportWorker';

// Per-portal (or, for team exports, per-project) queue and hourly limits, so one
// busy portal can't fill the queue.

export const EXPORTS_QUEUED = 5;
export const EXPORTS_PER_HOUR = 50;

type Requester =
  { userId: string; apiKeyId?: never } | { userId?: never; apiKeyId: string };

export async function requestExport(
  input: Requester & {
    projectId: string;
    portalId: string | null;
    definition: ExportDefinition;
  }
) {
  const scope = and(
    eq(reports.project, input.projectId),
    eq(reports.kind, 'export'),
    input.portalId === null
      ? isNull(reports.portal)
      : eq(reports.portal, input.portalId)
  );
  let prepared;
  try {
    // Checked outside the lock, since it reads the project, portal and record sets.
    prepared = await prepareExport(db, {
      projectId: input.projectId,
      portalId: input.portalId,
      ...(input.apiKeyId
        ? { triggeredBy: null, triggeredByApiKey: input.apiKeyId }
        : { triggeredBy: input.userId! }),
      definition: input.definition
    });
  } catch (err) {
    if (err instanceof ReportCannotGenerate) {
      throw new ApiError('BadRequest', err.message);
    }
    throw err;
  }
  // Limits and insert under one lock per portal (or project), so concurrent
  // requests can't all pass the checks.
  const id = await db.transaction(async (tx) => {
    await tx.execute(
      sql`SELECT pg_advisory_xact_lock(hashtext(${`exports:${input.portalId ?? input.projectId}`}))`
    );
    const [[queued], [lastHour]] = await Promise.all([
      tx
        .select({ n: count() })
        .from(reports)
        .where(and(scope, eq(reports.status, 'pending'))),
      tx
        .select({ n: count() })
        .from(reports)
        .where(
          and(scope, gt(reports.dateCreated, sql`now() - interval '1 hour'`))
        )
    ]);
    if (queued.n >= EXPORTS_QUEUED) {
      throw new ApiError(
        'BadRequest',
        `${EXPORTS_QUEUED} exports are already being prepared. Try again when one is ready.`
      );
    }
    if (lastHour.n >= EXPORTS_PER_HOUR) {
      throw new ApiError(
        'BadRequest',
        `At most ${EXPORTS_PER_HOUR} exports an hour. Try again later.`
      );
    }
    return insertExport(tx, prepared);
  });
  // Only a head start: the export lane's next scheduled run picks it up anyway.
  await nudgeReportWorker('exports').catch((err: unknown) =>
    logger.warn("Couldn't start the export worker", { err })
  );
  const [row] = await db
    .select({
      id: reports.id,
      kind: reports.kind,
      status: reports.status,
      dateCreated: reports.dateCreated
    })
    .from(reports)
    .where(eq(reports.id, id));
  return row;
}

// File links come from the portal's reports once complete.
export async function getPortalExport(input: {
  projectId: string;
  portalId: string;
  exportId: string;
}) {
  const [row] = await db
    .select({
      id: reports.id,
      status: reports.status,
      attempts: reports.attempts,
      errorMessage: reports.errorMessage,
      definition: reports.definition,
      dateCreated: reports.dateCreated,
      dateExpires: reports.dateExpires,
      dateDeleted: reports.dateDeleted
    })
    .from(reports)
    .where(
      and(
        eq(reports.id, input.exportId),
        eq(reports.project, input.projectId),
        eq(reports.portal, input.portalId),
        eq(reports.kind, 'export')
      )
    );
  if (!row || row.dateDeleted) {
    throw new ApiError('NotFound', 'Export not found');
  }
  const expired = !!row.dateExpires && row.dateExpires <= new Date();
  const files =
    row.status === 'complete'
      ? await db
          .select({
            id: reportFiles.id,
            kind: reportFiles.kind,
            sha256: reportFiles.sha256,
            bytes: reportFiles.bytes,
            rows: reportFiles.rows
          })
          .from(reportFiles)
          .where(eq(reportFiles.report, row.id))
          .orderBy(reportFiles.kind)
      : [];
  return {
    id: row.id,
    // Claimed by a worker means generating; otherwise queued.
    status:
      row.status !== 'pending'
        ? row.status
        : row.attempts > 0
          ? ('generating' as const)
          : ('queued' as const),
    error: row.status === 'failed' ? row.errorMessage : null,
    definition: row.definition as ExportDefinition,
    dateCreated: row.dateCreated,
    dateExpires: row.dateExpires,
    expired,
    files
  };
}
