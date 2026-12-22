// The worker queues one email per recipient in report_deliveries and the API
// sends them: the worker may have no internet access.
// On-demand and failed reports send nothing.

import { and, eq, inArray, isNotNull, isNull, sql } from 'drizzle-orm';

import {
  portalMembers,
  portalProjects,
  portals,
  projects,
  reportDeliveries,
  reportFiles,
  reportTemplates,
  reports,
  teamMembers,
  teams,
  users,
  type Db
} from 'db';
import type { AttentionItem, ReportSnapshot } from '../engine/compute';
import type { ExportDefinition } from '../engine/definition';
import { formatRange } from '../engine/periods';
import type { Store } from './generate';
import { localDate } from './prepare';

export type DeliveryAudience = 'team' | 'portal';

// Everything the API needs, so it never reads the report back.
export type DeliveryPayload = {
  reportId: string;
  teamSlug: string;
  projectSlug: string;
  // Portal recipients' links open here.
  portalSlug: string | null;
  portalProjectSlug?: string | null;
  // For portal members' emails ("from Northwind Automation").
  teamName: string;
  subject: string;
  title: string;
  // "September 2026".
  period: string;
  attentionCount: number;
  // Team recipients only.
  attention: Pick<AttentionItem, 'severity' | 'title' | 'detail'>[];
  // traces is absent from emails queued before it was added.
  export?: { rows: number; traces?: number };
};

// With more than one, emails name which project this is about.
const portalProjectCount = sql<number>`(
  SELECT count(*)::int FROM ${portalProjects} siblings
  WHERE siblings.portal = ${portalProjects.portal}
)`;

// The portal's name ("Bayside Physio: Payments platform" when it shows
// several projects), else the project's.
function emailSubject(report: {
  portalName: string | null;
  portalProjectLabel: string | null;
  portalProjectCount: number | null;
  projectName: string;
}): string {
  if (!report.portalName) {
    return report.projectName;
  }
  return (report.portalProjectCount ?? 0) > 1 && report.portalProjectLabel
    ? `${report.portalName}: ${report.portalProjectLabel}`
    : report.portalName;
}

// Smaller exports are ready before anyone would look away.
export const LARGE_EXPORT_ROWS = 10_000;

// Caps one run, so a backlog can't hold the worker up.
const BATCH = 20;

type Recipient = { user: string; email: string; audience: DeliveryAudience };

// { portalMembers: boolean, teamMembers: userId[] }.
type Recipients = { portalMembers?: boolean; teamMembers?: string[] };

// The owner has no team_members row, so is checked separately.
async function chosenTeamMembers(
  db: Db,
  team: string,
  chosen: string[]
): Promise<Recipient[]> {
  if (chosen.length === 0) {
    return [];
  }
  const [owner, members] = await Promise.all([
    db
      .select({ user: users.id, email: users.email })
      .from(teams)
      .innerJoin(users, eq(users.id, teams.owner))
      .where(and(eq(teams.id, team), inArray(teams.owner, chosen))),
    db
      .select({ user: users.id, email: users.email })
      .from(teamMembers)
      .innerJoin(users, eq(users.id, teamMembers.user))
      .where(and(eq(teamMembers.team, team), inArray(teamMembers.user, chosen)))
  ]);
  return [...owner, ...members].map((r) => ({ ...r, audience: 'team' }));
}

// `portal` is the portal_projects id.
async function portalRecipients(db: Db, portal: string): Promise<Recipient[]> {
  const rows = await db
    .select({ user: users.id, email: users.email })
    .from(portalProjects)
    .innerJoin(portalMembers, eq(portalMembers.portal, portalProjects.portal))
    .innerJoin(users, eq(users.id, portalMembers.user))
    .where(eq(portalProjects.id, portal));
  return rows.map((r) => ({ ...r, audience: 'portal' }));
}

// Someone both chosen and in the portal gets the team's email, which says more.
function byEmail(recipients: Recipient[]): Recipient[] {
  const seen = new Map<string, Recipient>();
  for (const r of recipients) {
    const key = r.email.toLowerCase();
    if (!seen.has(key)) {
      seen.set(key, r);
    }
  }
  return [...seen.values()];
}

// Queued in one transaction with marking the report done, so a crash
// part-way leaves it for the next run.
export async function queueDeliveries(
  deps: { db: Db; store: Pick<Store, 'get'> },
  now: Date = new Date()
): Promise<number> {
  return deps.db.transaction(async (tx) => {
    const due = await tx
      .select({
        id: reports.id,
        portal: reports.portal,
        periodStart: reports.periodStart,
        periodEnd: reports.periodEnd,
        timezone: reports.timezone,
        snapshotPath: reports.snapshotPath,
        templateName: reportTemplates.name,
        recipients: reportTemplates.recipients,
        projectSlug: projects.slug,
        projectName: projects.name,
        team: teams.id,
        teamSlug: teams.slug,
        teamName: teams.name,
        portalSlug: portals.slug,
        portalProjectSlug: portalProjects.slug,
        portalProjectLabel: portalProjects.label,
        portalProjectCount: portalProjectCount,
        portalName: portals.name
      })
      .from(reports)
      .innerJoin(reportTemplates, eq(reportTemplates.id, reports.template))
      .innerJoin(projects, eq(projects.id, reports.project))
      .innerJoin(teams, eq(teams.id, projects.team))
      .leftJoin(portalProjects, eq(portalProjects.id, reports.portal))
      .leftJoin(portals, eq(portals.id, portalProjects.portal))
      .where(
        and(
          eq(reports.scheduled, true),
          eq(reports.status, 'complete'),
          isNull(reports.dateDeliveriesQueued)
        )
      )
      .orderBy(reports.dateCreated)
      .limit(BATCH)
      .for('update', { of: reports, skipLocked: true });

    let queued = 0;
    for (const report of due) {
      // Expired or deleted before its emails were queued: nothing to link to.
      let snapshot: ReportSnapshot | null = null;
      if (report.snapshotPath) {
        try {
          snapshot = JSON.parse(
            await deps.store.get(report.snapshotPath)
          ) as ReportSnapshot;
        } catch (err) {
          // Left for the next run, without holding up the others.
          console.error(
            `Couldn't read report ${report.id}'s snapshot to email it`,
            err
          );
          continue;
        }
      }

      if (snapshot) {
        const recipients = (report.recipients ?? {}) as Recipients;
        const team = await chosenTeamMembers(
          tx as unknown as Db,
          report.team,
          recipients.teamMembers ?? []
        );
        const portal =
          recipients.portalMembers && report.portal
            ? await portalRecipients(tx as unknown as Db, report.portal)
            : [];
        const attention = snapshot.blocks.flatMap((b) =>
          b.type === 'needs_attention' ? b.items : []
        );
        const cover = snapshot.blocks.find((b) => b.type === 'cover');
        const rows = byEmail([...team, ...portal]).map(
          (r): typeof reportDeliveries.$inferInsert => {
            const payload: DeliveryPayload = {
              reportId: report.id,
              teamSlug: report.teamSlug,
              projectSlug: report.projectSlug,
              portalSlug: report.portalSlug,
              portalProjectSlug: report.portalProjectSlug,
              teamName: report.teamName,
              subject: emailSubject(report),
              title: cover?.title ?? report.templateName,
              period: formatRange({
                start: localDate(report.periodStart, report.timezone),
                end: localDate(
                  new Date(report.periodEnd.getTime() - 1),
                  report.timezone
                )
              }),
              attentionCount: snapshot.attentionCount,
              attention:
                r.audience === 'team'
                  ? attention.map(({ severity, title, detail }) => ({
                      severity,
                      title,
                      detail
                    }))
                  : []
            };
            return { ...r, report: report.id, payload };
          }
        );
        if (rows.length > 0) {
          const inserted = await tx
            .insert(reportDeliveries)
            .values(rows)
            .onConflictDoNothing()
            .returning({ id: reportDeliveries.id });
          queued += inserted.length;
        }
      }

      await tx
        .update(reports)
        .set({ dateDeliveriesQueued: now })
        .where(eq(reports.id, report.id));
    }
    return queued;
  });
}

// Every completed export is marked done in the same transaction, emailed or
// not, so each is looked at once.
export async function queueExportDeliveries(
  deps: { db: Db },
  now: Date = new Date()
): Promise<number> {
  return deps.db.transaction(async (tx) => {
    const due = await tx
      .select({
        id: reports.id,
        portal: reports.portal,
        periodStart: reports.periodStart,
        periodEnd: reports.periodEnd,
        timezone: reports.timezone,
        definition: reports.definition,
        user: users.id,
        email: users.email,
        projectSlug: projects.slug,
        projectName: projects.name,
        teamSlug: teams.slug,
        teamName: teams.name,
        portalSlug: portals.slug,
        portalProjectSlug: portalProjects.slug,
        portalProjectLabel: portalProjects.label,
        portalProjectCount: portalProjectCount,
        portalName: portals.name
      })
      .from(reports)
      .innerJoin(projects, eq(projects.id, reports.project))
      .innerJoin(teams, eq(teams.id, projects.team))
      .leftJoin(portalProjects, eq(portalProjects.id, reports.portal))
      .leftJoin(portals, eq(portals.id, portalProjects.portal))
      .leftJoin(users, eq(users.id, reports.triggeredBy))
      .where(
        and(
          eq(reports.kind, 'export'),
          eq(reports.status, 'complete'),
          isNull(reports.dateDeliveriesQueued)
        )
      )
      .orderBy(reports.dateCreated)
      .limit(BATCH)
      .for('update', { of: reports, skipLocked: true });
    if (due.length === 0) {
      return 0;
    }

    const counts = await tx
      .select({
        report: reportFiles.report,
        kind: reportFiles.kind,
        rows: reportFiles.rows
      })
      .from(reportFiles)
      .where(
        and(
          inArray(
            reportFiles.report,
            due.map((r) => r.id)
          ),
          inArray(reportFiles.kind, ['csv', 'manifest']),
          isNotNull(reportFiles.rows)
        )
      );
    const countsOf = (kind: 'csv' | 'manifest') =>
      new Map(
        counts.filter((f) => f.kind === kind).map((f) => [f.report, f.rows!])
      );
    const rowsOf = countsOf('csv');
    const tracesOf = countsOf('manifest');

    let queued = 0;
    for (const report of due) {
      const rows = rowsOf.get(report.id);
      // Someone removed since has no one to tell.
      if (
        rows !== undefined &&
        rows >= LARGE_EXPORT_ROWS &&
        report.user &&
        report.email
      ) {
        const payload: DeliveryPayload = {
          reportId: report.id,
          teamSlug: report.teamSlug,
          projectSlug: report.projectSlug,
          portalSlug: report.portalSlug,
          portalProjectSlug: report.portalProjectSlug,
          teamName: report.teamName,
          subject: emailSubject(report),
          title: (report.definition as ExportDefinition).name ?? 'Your export',
          period: formatRange({
            start: localDate(report.periodStart, report.timezone),
            end: localDate(
              new Date(report.periodEnd.getTime() - 1),
              report.timezone
            )
          }),
          attentionCount: 0,
          attention: [],
          export: { rows, traces: tracesOf.get(report.id) }
        };
        const inserted = await tx
          .insert(reportDeliveries)
          .values({
            report: report.id,
            audience: report.portal ? 'portal' : 'team',
            user: report.user,
            email: report.email,
            payload
          })
          .onConflictDoNothing()
          .returning({ id: reportDeliveries.id });
        queued += inserted.length;
      }
      await tx
        .update(reports)
        .set({ dateDeliveriesQueued: now })
        .where(eq(reports.id, report.id));
    }
    return queued;
  });
}
