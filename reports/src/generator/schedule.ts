// Data-driven, never on a clock: a period is queued once its days are final,
// however late. Only the latest period is considered, so a worker down for
// weeks doesn't send a backlog. Each portal is made ready on its own, as its
// days can lag during a rollup rebuild.

import { and, eq, isNotNull, isNull } from 'drizzle-orm';

import {
  projects,
  teamHasFeature,
  reportScheduleSkips,
  reportTemplateVersions,
  reportTemplates,
  reports,
  type Db
} from 'db';
import type { Period, TemplateDefinition } from '../engine/definition';
import { definitionProblems } from '../engine/validate';
import { dayStates, pendingReport, portalFilterOf } from './generate';
import { localDate, periodFor, readiness } from './prepare';
import { templatePortals } from './targets';

// previous_week sends on Mondays, previous_month on the 1st. Other periods are
// on demand only.
const SCHEDULABLE_PERIODS: readonly Period['kind'][] = [
  'previous_week',
  'previous_month'
];

export function isSchedulable(period: Period): boolean {
  return SCHEDULABLE_PERIODS.includes(period.kind);
}

// Idempotent: one scheduled report per template per period
// (reports_scheduled_period_unique).
export async function queueScheduledReports(
  db: Db,
  now: Date = new Date()
): Promise<number> {
  const templates = await db
    .select({
      id: reportTemplates.id,
      project: reportTemplates.project,
      allPortals: reportTemplates.allPortals,
      version: reportTemplates.currentVersion,
      definition: reportTemplateVersions.definition,
      dateScheduled: reportTemplates.dateScheduled,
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
        eq(reportTemplates.scheduled, true),
        isNotNull(reportTemplates.dateScheduled),
        isNull(reportTemplates.dateDeleted),
        // Schedules pause for a team without them.
        teamHasFeature(projects.team, 'reportScheduling')
      )
    )
    .orderBy(reportTemplates.dateCreated);

  const targets = await templatePortals(db, templates);
  let queued = 0;
  for (const template of templates) {
    const forPortals = targets.get(template.id)!;
    const audiences: { portal: string | null; portalFilter: unknown }[] =
      template.allPortals || forPortals.length > 0
        ? forPortals.map((p) => ({
            portal: p.id,
            portalFilter: portalFilterOf(p)
          }))
        : [{ portal: null, portalFilter: null }];
    for (const audience of audiences) {
      // One bad template or portal never holds up the rest.
      try {
        queued += await queueTemplate(db, { ...template, ...audience }, now);
      } catch (err) {
        console.error(
          `Couldn't schedule report template ${template.id} for ${audience.portal ?? 'the team'}`,
          err
        );
      }
    }
  }
  return queued;
}

// Returns 1 if queued, else 0.
async function queueTemplate(
  db: Db,
  template: {
    id: string;
    project: string;
    portal: string | null;
    portalFilter: unknown;
    version: number;
    definition: unknown;
    dateScheduled: Date | null;
    timezone: string;
    projectCreated: Date;
  },
  now: Date
): Promise<number> {
  const definition = template.definition as TemplateDefinition;
  if (
    !isSchedulable(definition.period) ||
    definitionProblems(definition).length > 0
  ) {
    return 0;
  }
  const period = periodFor(definition, now, template.timezone);
  // A period that ended before the schedule was turned on isn't sent.
  if (period.end <= template.dateScheduled!) {
    return 0;
  }
  const firstDay = localDate(template.projectCreated, template.timezone);
  if (period.current.end < firstDay) {
    return 0;
  }

  const [existing] = await db
    .select({ id: reports.id })
    .from(reports)
    .where(
      and(
        eq(reports.template, template.id),
        eq(reports.periodStart, period.start),
        eq(reports.scheduled, true),
        template.portal === null
          ? isNull(reports.portal)
          : eq(reports.portal, template.portal)
      )
    )
    .limit(1);
  if (existing) {
    return 0;
  }
  // Checked second: a delete replaces the report with a skip in one go.
  const [skipped] = await db
    .select({ id: reportScheduleSkips.id })
    .from(reportScheduleSkips)
    .where(
      and(
        eq(reportScheduleSkips.template, template.id),
        eq(reportScheduleSkips.periodStart, period.start),
        template.portal === null
          ? isNull(reportScheduleSkips.portal)
          : eq(reportScheduleSkips.portal, template.portal)
      )
    )
    .limit(1);
  if (skipped) {
    return 0;
  }

  const ready = readiness(
    period,
    await dayStates(
      db,
      template.project,
      { start: period.previous.start, end: period.current.end },
      template.portal
    ),
    firstDay
  );
  // The previous period's too, so its comparisons won't change.
  if (ready.missing.length > 0 || !ready.final) {
    return 0;
  }

  const inserted = await db
    .insert(reports)
    .values(
      pendingReport({
        template: { ...template, definition },
        period,
        timezone: template.timezone,
        triggeredBy: null
      })
    )
    .onConflictDoNothing()
    .returning({ id: reports.id });
  return inserted.length;
}
