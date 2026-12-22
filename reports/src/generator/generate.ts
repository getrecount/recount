// A complete report is immutable; until then every attempt starts from
// scratch. Files are named by their hashes, so an attempt can never overwrite
// a PDF another attempt issued.

import {
  and,
  between,
  desc,
  eq,
  isNotNull,
  isNull,
  ne,
  or,
  sql
} from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import type { S3Client } from '@aws-sdk/client-s3';

import {
  LOOKBACK_DAYS,
  getTeamEntitlements,
  isFinal,
  loadRecordSets,
  viewProblems,
  portalRebuildPending,
  portalProjects,
  portals,
  projectSummaryDays,
  projects,
  reportFiles,
  reportLabels,
  reportRetentionFor,
  reportTemplateVersions,
  reportTemplates,
  reports,
  teams,
  type Db,
  type Entitlements,
  type PortalTraceScope,
  type ViewScope
} from 'db';
import {
  computeReport,
  type ReportLabels,
  type ReportSnapshot,
  type SentReport
} from '../engine/compute';
import { EMPTY_PERIOD, type PeriodData } from '../engine/metrics';
import {
  loadLiveDays,
  loadPeriodData,
  mergePeriodData,
  MAX_LIVE_TRACES,
  readForReport,
  TooMuchLiveData
} from '../engine/data';
import { addDays, type ResolvedPeriod } from '../engine/periods';
import type {
  ExportDefinition,
  TemplateDefinition
} from '../engine/definition';
import { definitionProblems, recordSetsOf } from '../engine/validate';
import { renderReportPdf } from '../render/document';
import { resolveBranding } from './branding';
import { ReportCannotGenerate, ReportNotReady } from './errors';
import type { Store } from './store';
import {
  buildExport,
  buildRecords,
  IssuedFiles,
  type IssuedFile
} from './records';
import {
  canonicalJson,
  dayStart,
  describeScope,
  expiryFor,
  localDate,
  periodFor,
  periodsFromRow,
  checkDays,
  readiness,
  sha256,
  verifyAddress
} from './prepare';
import { portalsOfTemplate } from './targets';

export type GenerateDeps = {
  db: Db;
  s3: S3Client;
  store: Store;
  // Where portal logos are read from.
  bucket: string;
  // For the verify link printed on the PDF.
  appUrl: string;
  now?: () => Date;
};

export { ReportCannotGenerate, ReportNotReady } from './errors';
export type { Store } from './store';

// Only branding/ is public; reports are only served through the API.
export function reportKeys(
  projectId: string,
  reportId: string,
  hashes: { snapshot: string; pdf: string }
) {
  const base = `reports/${projectId}/${reportId}`;
  return {
    snapshot: `${base}/snapshot-${hashes.snapshot}.json`,
    pdf: `${base}/report-${hashes.pdf}.pdf`
  };
}

function refuseInvalid(definition: TemplateDefinition) {
  const problems = definitionProblems(definition);
  if (problems.length > 0) {
    throw new ReportCannotGenerate(problems.join(' '));
  }
}

// Unrolled days are read from raw traces, except those older than summarise's
// lookback: they never will be rolled up, and their traces may be purged.
function refuseNeverSummarised(missing: string[], today: string) {
  if (missing.length > 0 && missing[0] < addDays(today, -LOOKBACK_DAYS)) {
    throw new ReportCannotGenerate(
      `${missing.length === 1 ? '1 day' : `${missing.length} days`} of this period (from ${missing[0]}) were never summarised, so it can't be generated`
    );
  }
}

async function regeneratedPeriod(
  db: Db,
  reportId: string,
  templateId: string,
  definition: TemplateDefinition
): Promise<{
  period: ResolvedPeriod & { start: Date; end: Date };
  timezone: string;
  portal: string | null;
}> {
  const [old] = await db
    .select({
      periodStart: reports.periodStart,
      periodEnd: reports.periodEnd,
      timezone: reports.timezone,
      status: reports.status,
      dateDeleted: reports.dateDeleted,
      portal: reports.portal,
      definition: reportTemplateVersions.definition
    })
    .from(reports)
    .innerJoin(
      reportTemplateVersions,
      and(
        eq(reportTemplateVersions.template, reports.template),
        eq(reportTemplateVersions.version, reports.templateVersion)
      )
    )
    .where(and(eq(reports.id, reportId), eq(reports.template, templateId)));
  if (!old) {
    throw new ReportCannotGenerate('Report not found');
  }
  if (old.status === 'pending') {
    throw new ReportCannotGenerate(
      "This report is still being generated, so it can't be regenerated yet"
    );
  }
  if (old.dateDeleted) {
    throw new ReportCannotGenerate(
      "This report was deleted, so it can't be regenerated"
    );
  }
  // Same instants and original timezone. A different period kind could fit
  // the same dates but compares with a different previous period, so refuse.
  const changed = new ReportCannotGenerate(
    "The template's period has changed since this report was made, so it can't be regenerated. Generate a new report instead."
  );
  if (
    (old.definition as TemplateDefinition).period.kind !==
    definition.period.kind
  ) {
    throw changed;
  }
  try {
    return {
      period: {
        ...periodsFromRow(definition, old),
        start: old.periodStart,
        end: old.periodEnd
      },
      timezone: old.timezone,
      portal: old.portal
    };
  } catch {
    throw changed;
  }
}

// One pending report per portal the template is for (or one for the team).
// With `regenerate`, a single report superseding that one, for its period and
// audience.
export async function createReports(
  db: Db,
  input: {
    templateId: string;
    triggeredBy: string;
    now?: Date;
    regenerate?: string;
  }
): Promise<string[]> {
  const [row] = await db
    .select({
      project: reportTemplates.project,
      allPortals: reportTemplates.allPortals,
      version: reportTemplates.currentVersion,
      definition: reportTemplateVersions.definition,
      timezone: projects.timezone,
      projectCreated: projects.dateCreated
    })
    .from(reportTemplates)
    .innerJoin(
      reportTemplateVersions,
      and(
        eq(reportTemplateVersions.template, reportTemplates.id),
        eq(reportTemplateVersions.version, reportTemplates.currentVersion)
      )
    )
    .innerJoin(projects, eq(projects.id, reportTemplates.project))
    .where(
      and(
        eq(reportTemplates.id, input.templateId),
        isNull(reportTemplates.dateDeleted)
      )
    );
  if (!row) {
    throw new ReportCannotGenerate(
      `Report template ${input.templateId} not found`
    );
  }
  const definition = row.definition as TemplateDefinition;
  refuseInvalid(definition);
  const now = input.now ?? new Date();

  const forPortals = await portalsOfTemplate(db, {
    id: input.templateId,
    ...row
  });
  if (row.allPortals && forPortals.length === 0) {
    throw new ReportCannotGenerate(
      'This template is for every portal, and the project has none yet'
    );
  }
  let audiences: { portal: string | null; portalFilter: unknown }[] =
    forPortals.length > 0
      ? forPortals.map((p) => ({
          portal: p.id,
          portalFilter: portalFilterOf(p)
        }))
      : [{ portal: null, portalFilter: null }];

  let resolved: {
    period: ResolvedPeriod & { start: Date; end: Date };
    timezone: string;
  };
  if (input.regenerate) {
    const regenerated = await regeneratedPeriod(
      db,
      input.regenerate,
      input.templateId,
      definition
    );
    const audience = audiences.find((a) => a.portal === regenerated.portal);
    if (!audience) {
      throw new ReportCannotGenerate(
        "The template's portals have changed since this report was made, so it can't be regenerated. Generate a new report instead."
      );
    }
    audiences = [audience];
    resolved = regenerated;
  } else {
    resolved = {
      period: periodFor(definition, now, row.timezone),
      timezone: row.timezone
    };
  }
  const { period, timezone } = resolved;

  const today = localDate(now, timezone);
  // Today is fine (read live); days after it have nothing to count yet.
  if (period.current.end > today) {
    throw new ReportCannotGenerate(
      "The report's period hasn't ended yet, so it can't be generated"
    );
  }
  const { missing } = readiness(
    period,
    await dayStates(db, row.project, period.current),
    localDate(row.projectCreated, timezone)
  );
  refuseNeverSummarised(missing, today);

  const created = await db
    .insert(reports)
    .values(
      audiences.map((audience) =>
        pendingReport({
          template: { id: input.templateId, ...row, ...audience, definition },
          period,
          timezone,
          triggeredBy: input.triggeredBy,
          supersedes: input.regenerate ?? null
        })
      )
    )
    .returning({ id: reports.id });
  return created.map((r) => r.id);
}

// triggeredBy null means scheduled.
export function pendingReport(input: {
  template: {
    id: string;
    project: string;
    portal: string | null;
    portalFilter: unknown;
    version: number;
    definition: TemplateDefinition;
  };
  period: { start: Date; end: Date };
  timezone: string;
  triggeredBy: string | null;
  supersedes?: string | null;
}): typeof reports.$inferInsert {
  const { template } = input;
  return {
    project: template.project,
    template: template.id,
    templateVersion: template.version,
    portal: template.portal,
    supersedes: input.supersedes ?? null,
    scheduled: input.triggeredBy === null,
    triggeredBy: input.triggeredBy,
    periodStart: input.period.start,
    periodEnd: input.period.end,
    timezone: input.timezone,
    resolvedFilter: {
      scope: template.definition.scope,
      portal: template.portal ? template.portalFilter : null
    },
    recordSets: recordSetsOf(template.definition),
    // Settled at generation.
    final: false
  };
}

async function loadContext(db: Db, reportId: string) {
  const [row] = await db
    .select({
      report: reports,
      definition: reportTemplateVersions.definition,
      templateName: reportTemplates.name,
      templateVersionCreated: reportTemplateVersions.dateCreated,
      retention: reportTemplates.retention,
      teamId: teams.id,
      projectName: projects.name,
      projectSlug: projects.slug,
      projectCreated: projects.dateCreated,
      teamName: teams.name,
      teamSlug: teams.slug,
      portalName: portals.name,
      branding: portals.branding
    })
    .from(reports)
    .innerJoin(
      reportTemplateVersions,
      and(
        eq(reportTemplateVersions.template, reports.template),
        eq(reportTemplateVersions.version, reports.templateVersion)
      )
    )
    .innerJoin(reportTemplates, eq(reportTemplates.id, reports.template))
    .innerJoin(projects, eq(projects.id, reports.project))
    .innerJoin(teams, eq(teams.id, projects.team))
    .leftJoin(portalProjects, eq(portalProjects.id, reports.portal))
    .leftJoin(portals, eq(portals.id, portalProjects.portal))
    .where(eq(reports.id, reportId));
  return row;
}

// Portal labels override the project's.
async function loadLabels(
  db: Db,
  projectId: string,
  portal: string | null
): Promise<ReportLabels> {
  const rows = await db
    .select({
      kind: reportLabels.kind,
      raw: reportLabels.raw,
      label: reportLabels.label
    })
    .from(reportLabels)
    .where(
      and(
        eq(reportLabels.project, projectId),
        portal === null
          ? isNull(reportLabels.portal)
          : or(isNull(reportLabels.portal), eq(reportLabels.portal, portal))
      )
    )
    // Project defaults first, so portal overrides win.
    .orderBy(sql`${reportLabels.portal} NULLS FIRST`);
  const labels: ReportLabels = { workflow: {}, reason: {} };
  for (const row of rows) {
    labels[row.kind][row.raw] = row.label;
  }
  return labels;
}

// For a portal, a day awaiting a portal rebuild isn't final.
export async function dayStates(
  db: Db,
  projectId: string,
  range: { start: string; end: string },
  portal: string | null = null
) {
  const d = projectSummaryDays;
  const final = portal
    ? sql<boolean>`${isFinal} AND NOT ${portalRebuildPending(portal)}`
    : sql<boolean>`${isFinal}`;
  const rows = await db
    .select({
      date: d.date,
      rolled: sql<boolean>`${d.dateRolled} IS NOT NULL`,
      final
    })
    .from(d)
    .where(
      and(eq(d.project, projectId), between(d.date, range.start, range.end))
    );
  return rows;
}

// Must run in readForReport's snapshot, so a day rolled up meanwhile isn't
// read twice (rollups and traces). Scheduled reports wait for unrolled days;
// on-demand ones read them live.
async function loadData(
  tx: Db,
  report: typeof reports.$inferSelect,
  periods: ResolvedPeriod,
  firstDay: string,
  today: string
): Promise<{
  current: PeriodData;
  previous: PeriodData | null;
  final: boolean;
  liveDays: string[];
}> {
  const ready = readiness(
    periods,
    await dayStates(
      tx,
      report.project,
      { start: periods.previous.start, end: periods.current.end },
      report.portal
    ),
    firstDay
  );
  const live = ready.missing;
  if (live.length > 0) {
    if (report.scheduled) {
      throw new ReportNotReady(
        `Not rolled up yet: ${live.slice(0, 5).join(', ')}${live.length > 5 ? ` and ${live.length - 5} more days` : ''}`
      );
    }
    refuseNeverSummarised(live, today);
  }
  const liveData =
    live.length === 0
      ? EMPTY_PERIOD
      : await loadLiveDays(
          tx,
          report.project,
          live.map((date) => ({
            date,
            dayStart: dayStart(date, report.timezone),
            dayEnd: dayStart(addDays(date, 1), report.timezone)
          })),
          report.portal
        );
  const current = mergePeriodData(
    await loadPeriodData(tx, report.project, periods.current, report.portal),
    liveData
  );
  const previous = ready.hasPrevious
    ? await loadPeriodData(tx, report.project, periods.previous, report.portal)
    : null;
  return {
    current,
    previous,
    final: ready.final && live.length === 0,
    liveDays: live
  };
}

function liveDataRefused(err: unknown): unknown {
  return err instanceof TooMuchLiveData
    ? new ReportCannotGenerate(
        `Too much data to compute: the days not summarised yet hold ${err.traces.toLocaleString('en')} runs, over the limit of ${MAX_LIVE_TRACES.toLocaleString('en')}. Narrow the period, or generate the report once those days are summarised.`
      )
    : err;
}

// The latest final report for exactly the previous period, from the same
// template version and filter. Without one, figures are recalculated;
// templateChangedOn is set if one exists from another version.
export async function findSentPrevious(
  deps: Pick<GenerateDeps, 'db' | 'store'>,
  report: typeof reports.$inferSelect,
  periods: ResolvedPeriod,
  versionCreated: Date
): Promise<{ sent: SentReport | null; templateChangedOn: string | null }> {
  const r = reports;
  const forPreviousPeriod = and(
    eq(r.template, report.template!),
    report.portal ? eq(r.portal, report.portal) : isNull(r.portal),
    ne(r.id, report.id),
    eq(r.status, 'complete'),
    eq(r.final, true),
    isNull(r.dateDeleted),
    // Cleared on expiry.
    isNotNull(r.snapshotPath),
    eq(r.periodStart, dayStart(periods.previous.start, report.timezone)),
    eq(r.periodEnd, dayStart(addDays(periods.previous.end, 1), report.timezone))
  );

  const candidates = await deps.db
    .select({
      id: r.id,
      snapshotPath: r.snapshotPath,
      resolvedFilter: r.resolvedFilter
    })
    .from(r)
    .where(
      and(forPreviousPeriod, eq(r.templateVersion, report.templateVersion!))
    )
    .orderBy(desc(r.dateCreated))
    .limit(20);
  const match = candidates.find((c) =>
    sameFilter(c.resolvedFilter, report.resolvedFilter)
  );
  if (match) {
    const snapshot = JSON.parse(
      await deps.store.get(match.snapshotPath!)
    ) as ReportSnapshot;
    return { sent: { reportId: match.id, snapshot }, templateChangedOn: null };
  }

  const [otherVersion] = await deps.db
    .select({ id: r.id })
    .from(r)
    .where(
      and(forPreviousPeriod, ne(r.templateVersion, report.templateVersion!))
    )
    .limit(1);
  return {
    sent: null,
    templateChangedOn: otherVersion
      ? localDate(versionCreated, report.timezone)
      : null
  };
}

// Workflow order doesn't matter. Older reports stored the bare metadata
// filter, so they match on that alone.
function sameFilter(a: unknown, b: unknown): boolean {
  const parse = (f: unknown) => {
    const { scope, portal } = (f ?? {}) as {
      scope?: unknown;
      portal?: unknown;
    };
    const withWorkflows =
      portal !== null &&
      typeof portal === 'object' &&
      'sharedWorkflows' in portal;
    const p = portal as Partial<PortalTraceScope> | null | undefined;
    return {
      scope: canonicalJson(scope ?? null),
      metadataFilter: canonicalJson(
        (withWorkflows ? p?.metadataFilter : portal) ?? null
      ),
      sharedWorkflows: withWorkflows
        ? [...(p?.sharedWorkflows ?? [])].sort().join(',')
        : null
    };
  };
  const x = parse(a);
  const y = parse(b);
  return (
    x.scope === y.scope &&
    x.metadataFilter === y.metadataFilter &&
    (x.sharedWorkflows === null ||
      y.sharedWorkflows === null ||
      x.sharedWorkflows === y.sharedWorkflows)
  );
}

// 'skipped' if no longer pending. Throws on retryable errors after recording
// them on the report.
export async function generateReport(
  deps: GenerateDeps,
  reportId: string
): Promise<'complete' | 'failed' | 'skipped'> {
  const { db } = deps;
  const [head] = await db
    .select({
      kind: reports.kind,
      status: reports.status,
      project: reports.project
    })
    .from(reports)
    .where(eq(reports.id, reportId));
  if (!head) {
    throw new Error(`Report ${reportId} not found`);
  }
  if (head.status !== 'pending') {
    return 'skipped';
  }
  const ctx = head.kind === 'export' ? null : await loadContext(db, reportId);
  if (head.kind === 'summary' && !ctx) {
    throw new Error(`Report ${reportId} not found`);
  }

  const setError = (status: 'pending' | 'failed', err: unknown) =>
    db
      .update(reports)
      .set({
        status,
        errorMessage: err instanceof Error ? err.message : String(err)
      })
      .where(and(eq(reports.id, reportId), eq(reports.status, 'pending')));
  try {
    return await withIssuedFiles(deps, head.project, reportId, (files) =>
      ctx ? generate(deps, ctx, files) : generateExport(deps, reportId, files)
    );
  } catch (err) {
    if (err instanceof ReportCannotGenerate) {
      await setError('failed', err);
      return 'failed';
    }
    // So a report that finally fails says why. If saving fails too, rethrow the original.
    await setError('pending', err).catch((saveErr: unknown) =>
      console.error(`Couldn't record report ${reportId}'s error: ${saveErr}`)
    );
    throw err;
  }
}

// Issued files are deleted unless this attempt completes the report. The
// snapshot and PDF aren't among them: they're hash-keyed, so deleting one
// could take the complete report's.
async function withIssuedFiles(
  deps: GenerateDeps,
  projectId: string,
  reportId: string,
  attempt: (files: IssuedFiles) => Promise<'complete' | 'skipped'>
): Promise<'complete' | 'skipped'> {
  const files = new IssuedFiles(
    deps.store,
    `reports/${projectId}/${reportId}/${randomUUID()}`
  );
  const discard = () =>
    files
      .discard()
      .catch((err: unknown) =>
        console.error(`Couldn't delete report ${reportId}'s files: ${err}`)
      );
  let result: 'complete' | 'skipped' | undefined;
  try {
    result = await attempt(files);
    return result;
  } finally {
    if (result !== 'complete') {
      await discard();
    }
  }
}

// Without the audit records entitlement, drop records, the trace bundle and
// the blocks describing them. The template itself keeps them.
export function withEntitledBlocks(
  definition: TemplateDefinition,
  entitlements: Entitlements
): TemplateDefinition {
  if (entitlements.features.auditRecords) {
    return definition;
  }
  const { records: _records, includeTraces: _traces, ...rest } = definition;
  return {
    ...rest,
    blocks: definition.blocks.filter(
      (b) => b.type !== 'methodology' && b.type !== 'data_integrity'
    )
  };
}

async function generate(
  deps: GenerateDeps,
  ctx: NonNullable<Awaited<ReturnType<typeof loadContext>>>,
  files: IssuedFiles
): Promise<'complete' | 'skipped'> {
  const { db } = deps;
  const { report } = ctx;
  const reportId = report.id;

  const entitlements = await getTeamEntitlements(db, ctx.teamId);
  const definition = withEntitledBlocks(
    ctx.definition as TemplateDefinition,
    entitlements
  );
  refuseInvalid(definition);
  let periods;
  try {
    periods = periodsFromRow(definition, report);
  } catch (err) {
    throw new ReportCannotGenerate((err as Error).message);
  }
  const generatedAt = (deps.now ?? (() => new Date()))();
  const [labels, scope] = await Promise.all([
    loadLabels(db, report.project, report.portal),
    reportScope(db, report)
  ]);
  // One snapshot, so records never disagree with the figures.
  const { data, records } = await readForReport(db, async (tx) => {
    const data = await loadData(
      tx,
      report,
      periods,
      localDate(ctx.projectCreated, report.timezone),
      localDate(generatedAt, report.timezone)
    );
    const records = await buildRecords(
      {
        db: tx,
        s3: deps.s3,
        bucket: deps.bucket,
        files,
        projectId: report.project,
        reportId,
        scope,
        labels,
        range: periods.current,
        liveDays: data.liveDays,
        timezone: report.timezone
      },
      definition
    );
    return { data, records };
  }).catch((err: unknown) => {
    throw liveDataRefused(err);
  });
  const { current, previous, final } = data;
  const comparison = previous
    ? await findSentPrevious(deps, report, periods, ctx.templateVersionCreated)
    : { sent: null, templateChangedOn: null };
  const snapshot = computeReport({
    definition,
    periods,
    current,
    previous,
    labels,
    sent: comparison.sent,
    records,
    files: files.files.map(fileRef)
  });
  const snapshotJson = canonicalJson(snapshot);
  const snapshotHash = sha256(snapshotJson);

  // Capped by entitlements, which may have shrunk since the template was set up.
  const expires = expiryFor(
    reportRetentionFor(entitlements, ctx.retention),
    generatedAt
  );
  const branding = ctx.portalName
    ? await resolveBranding(deps.s3, deps.bucket, ctx.teamSlug, ctx.branding)
    : { logo: null, accent: null };
  const cover = snapshot.blocks.find((b) => b.type === 'cover');

  const pdf = await renderReportPdf({
    snapshot,
    meta: {
      reportId,
      title: cover?.title ?? ctx.templateName,
      subject: ctx.portalName ?? ctx.projectName,
      timezone: report.timezone,
      generatedAt: generatedAt.toISOString(),
      final,
      snapshotHash,
      keptUntil: expires ? localDate(expires, report.timezone) : null,
      comparedWith: snapshot.comparedWith ?? null,
      templateChangedOn: comparison.templateChangedOn,
      scope: describeScope(
        definition.scope,
        ctx.portalName ? { name: ctx.portalName } : null,
        snapshot.labels,
        ctx.teamName
      ),
      branding: { ...branding, name: ctx.teamName },
      verifyUrl: verifyAddress(deps.appUrl)
    }
  });

  const pdfHash = sha256(pdf);
  const keys = reportKeys(report.project, reportId, {
    snapshot: snapshotHash,
    pdf: pdfHash
  });
  await deps.store.put(keys.snapshot, snapshotJson, 'application/json');
  await deps.store.put(keys.pdf, pdf, 'application/pdf');

  return completeReport(
    db,
    reportId,
    {
      final,
      snapshotPath: keys.snapshot,
      snapshotHash,
      pdfPath: keys.pdf,
      pdfHash,
      attentionCount: snapshot.attentionCount,
      dateExpires: expires
    },
    files.files
  );
}

function fileRef(file: IssuedFile) {
  return {
    kind: file.kind,
    block: file.block,
    sha256: file.sha256,
    bytes: file.bytes,
    ...(file.rows !== undefined && { rows: file.rows })
  };
}

// No-op if another attempt finished first.
async function completeReport(
  db: Db,
  reportId: string,
  values: Partial<typeof reports.$inferInsert>,
  files: IssuedFile[]
): Promise<'complete' | 'skipped'> {
  return db.transaction(async (tx) => {
    const updated = await tx
      .update(reports)
      .set({ ...values, status: 'complete', errorMessage: null })
      .where(and(eq(reports.id, reportId), eq(reports.status, 'pending')))
      .returning({ id: reports.id });
    if (updated.length === 0) {
      return 'skipped';
    }
    if (files.length > 0) {
      await tx.insert(reportFiles).values(
        files.map((file) => ({
          report: reportId,
          kind: file.kind,
          block: file.block,
          path: file.key,
          sha256: file.sha256,
          bytes: file.bytes,
          rows: file.rows ?? null
        }))
      );
    }
    return 'complete';
  });
}

// Workflows sorted so equal filters compare equal.
export function portalFilterOf(portal: {
  metadataFilter?: unknown;
  sharedWorkflows?: readonly string[] | null;
}): PortalTraceScope {
  return {
    metadataFilter:
      (portal.metadataFilter as Record<string, unknown> | null) ?? null,
    sharedWorkflows: [...(portal.sharedWorkflows ?? [])].sort()
  };
}

// Uses the portal's filter as it is now, so revoking access applies to
// queued reports. The applied filter is stored back on the report.
async function reportScope(
  db: Db,
  report: {
    id: string;
    project: string;
    portal: string | null;
    resolvedFilter: unknown;
  }
): Promise<ViewScope> {
  const scope = await viewScopeFor(db, report.project, report.portal);
  if (!scope.portal) {
    return scope;
  }
  const resolved = report.resolvedFilter as Record<string, unknown>;
  const applied = portalFilterOf(scope.portal);
  if (canonicalJson(resolved.portal ?? null) !== canonicalJson(applied)) {
    const resolvedFilter = { ...resolved, portal: applied };
    await db
      .update(reports)
      .set({ resolvedFilter })
      .where(eq(reports.id, report.id));
    report.resolvedFilter = resolvedFilter;
  }
  return scope;
}

export async function viewScopeFor(
  db: Db,
  projectId: string,
  portalId: string | null
): Promise<ViewScope> {
  if (!portalId) {
    return { project: projectId, portal: null };
  }
  const [portal] = await db
    .select({
      metadataFilter: portalProjects.metadataFilter,
      sharedWorkflows: portalProjects.sharedWorkflows
    })
    .from(portalProjects)
    .where(eq(portalProjects.id, portalId));
  if (!portal) {
    throw new ReportCannotGenerate("This report's portal no longer exists.");
  }
  return {
    project: projectId,
    portal: {
      id: portalId,
      metadataFilter: portal.metadataFilter as Record<string, unknown> | null,
      sharedWorkflows: portal.sharedWorkflows
    }
  };
}

// --- Exports ---

// Long enough to hand on, short enough not to become a second archive.
export const EXPORT_RETENTION_DAYS = 90;
export const MAX_EXPORT_ROWS = 200_000;

// A person, or a Portal API key (no one to email).
type ExportRequester =
  | { triggeredBy: string; triggeredByApiKey?: never }
  | { triggeredBy: null; triggeredByApiKey: string };

type ExportRequest = ExportRequester & {
  projectId: string;
  portalId: string | null;
  definition: ExportDefinition;
  now?: Date;
};

// Rate limiting is the caller's job.
export async function createExport(
  db: Db,
  input: ExportRequest
): Promise<string> {
  return insertExport(db, await prepareExport(db, input));
}

// Split from the insert so callers can validate before taking a lock.
export async function prepareExport(db: Db, input: ExportRequest) {
  const [project] = await db
    .select({ timezone: projects.timezone })
    .from(projects)
    .where(eq(projects.id, input.projectId));
  if (!project) {
    throw new ReportCannotGenerate('Project not found');
  }
  const { range, view } = input.definition;
  const today = localDate(input.now ?? new Date(), project.timezone);
  if (range.start > range.end) {
    throw new ReportCannotGenerate(
      "The export's dates are the wrong way round."
    );
  }
  if (range.end > today) {
    throw new ReportCannotGenerate("The export can't cover days after today.");
  }
  const scope = await viewScopeFor(db, input.projectId, input.portalId);
  const set = (await loadRecordSets(db, input.projectId)).find(
    (s) => s.id === view.recordSet
  );
  if (!set) {
    throw new ReportCannotGenerate('Record set not found');
  }
  const problems = viewProblems(view, set, scope);
  if (problems.length > 0) {
    throw new ReportCannotGenerate(problems.join(' '));
  }
  const portalFilter = scope.portal ? portalFilterOf(scope.portal) : null;
  return {
    project: input.projectId,
    kind: 'export' as const,
    definition: input.definition,
    recordSets: [view.recordSet],
    portal: input.portalId,
    scheduled: false,
    triggeredBy: input.triggeredBy,
    triggeredByApiKey: input.triggeredByApiKey ?? null,
    periodStart: dayStart(range.start, project.timezone),
    periodEnd: dayStart(addDays(range.end, 1), project.timezone),
    timezone: project.timezone,
    resolvedFilter: { portal: portalFilter },
    final: false
  };
}

export type PreparedExport = Awaited<ReturnType<typeof prepareExport>>;

export async function insertExport(
  db: Db,
  values: PreparedExport
): Promise<string> {
  const [created] = await db
    .insert(reports)
    .values(values)
    .returning({ id: reports.id });
  return created.id;
}

async function generateExport(
  deps: GenerateDeps,
  reportId: string,
  files: IssuedFiles
): Promise<'complete' | 'skipped'> {
  const { db } = deps;
  const [report] = await db
    .select({
      report: reports,
      projectCreated: projects.dateCreated
    })
    .from(reports)
    .innerJoin(projects, eq(projects.id, reports.project))
    .where(eq(reports.id, reportId));
  if (!report) {
    throw new Error(`Report ${reportId} not found`);
  }
  const row = report.report;
  const definition = row.definition as ExportDefinition;
  const generatedAt = (deps.now ?? (() => new Date()))();
  const today = localDate(generatedAt, row.timezone);
  const scope = await reportScope(db, row);

  const firstDay = localDate(report.projectCreated, row.timezone);
  const labels = await loadLabels(db, row.project, row.portal);
  // Same snapshot as the records, or a roll-up in between would count a day twice.
  const { built, final } = await readForReport(db, async (tx) => {
    const days = await dayStates(tx, row.project, definition.range, row.portal);
    const checked = checkDays(definition.range, days, firstDay);
    const liveDays = checked.missing;
    const final = checked.final && liveDays.length === 0;
    refuseNeverSummarised(liveDays, today);
    const built = await buildExport(
      {
        db: tx,
        s3: deps.s3,
        bucket: deps.bucket,
        files,
        projectId: row.project,
        reportId,
        scope,
        labels,
        range: definition.range,
        liveDays,
        timezone: row.timezone
      },
      {
        view: definition.view,
        name: definition.name,
        maxRows: MAX_EXPORT_ROWS
      }
    );
    return { built, final };
  });

  const snapshot = {
    version: 1,
    kind: 'export',
    name: definition.name ?? null,
    view: definition.view,
    range: definition.range,
    timezone: row.timezone,
    final,
    ...built.summary,
    files: files.files.map(fileRef)
  };
  const snapshotJson = canonicalJson(snapshot);
  const snapshotHash = sha256(snapshotJson);
  const snapshotKey = `reports/${row.project}/${reportId}/snapshot-${snapshotHash}.json`;
  await deps.store.put(snapshotKey, snapshotJson, 'application/json');

  const expires = new Date(generatedAt);
  expires.setUTCDate(expires.getUTCDate() + EXPORT_RETENTION_DAYS);
  return completeReport(
    db,
    reportId,
    {
      final,
      snapshotPath: snapshotKey,
      snapshotHash,
      dateExpires: expires
    },
    files.files
  );
}
