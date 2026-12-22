// Against a real Postgres (PGlite).

import assert from 'node:assert/strict';
import path from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, it } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { and, eq, sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';

import {
  portalMembers,
  portalProjects,
  portals,
  projectSummaryDays,
  projects,
  removeReports,
  reportDeliveries,
  reportTemplateVersions,
  reportTemplates,
  reports,
  setTeamEntitlements,
  UNLIMITED_ENTITLEMENTS,
  teamMembers,
  teams,
  users,
  type Db
} from 'db';
import { insertPortals } from 'db/testFixtures';
import type { ReportSnapshot } from '../engine/compute';
import { defaultTemplate } from '../engine/defaults';
import type { Period } from '../engine/definition';
import { eachDay, type DateRange } from '../engine/periods';
import { queueDeliveries, type DeliveryPayload } from './deliveries';
import { queueScheduledReports } from './schedule';
import { setTemplatePortals } from './targets';

const teamOf = (project: string) =>
  sql<string>`(select team from projects where id = ${project})`;

// 07:00 in London on 1 October: September has just ended.
const NOW = new Date('2026-10-01T06:00:00Z');
const TIMEZONE = 'Europe/London';
const SEPTEMBER = { start: '2026-09-01', end: '2026-09-30' };
const AUGUST = { start: '2026-08-01', end: '2026-08-31' };
// Midnight to midnight in London, which is UTC+1 in September.
const SEPTEMBER_START = new Date('2026-08-31T23:00:00Z');
const SEPTEMBER_END = new Date('2026-09-30T23:00:00Z');

let client: PGlite;
let db: Db;
const people = {
  owner: '',
  admin: '',
  developer: '',
  client: '',
  outsider: ''
};
let seq = 0;

beforeAll(async () => {
  client = new PGlite();
  const pg = drizzle(client);
  await migrate(pg, {
    migrationsFolder: path.join(import.meta.dirname, '../../../db/drizzle')
  });
  db = pg as unknown as Db;
  for (const name of Object.keys(people) as (keyof typeof people)[]) {
    [{ id: people[name] }] = await db
      .insert(users)
      .values({
        firstName: name,
        lastName: 'Example',
        email: `${name}@example.com`
      })
      .returning({ id: users.id });
  }
});

afterAll(async () => {
  await client.close();
});

async function seedProject(opts: { scheduling?: boolean } = {}) {
  seq += 1;
  const [team] = await db
    .insert(teams)
    .values({ slug: `team-${seq}`, name: 'Northwind', owner: people.owner })
    .returning({ id: teams.id });
  await db.insert(teamMembers).values([
    { team: team.id, user: people.admin, role: 'admin' },
    { team: team.id, user: people.developer, role: 'developer' }
  ]);
  if (opts.scheduling === false) {
    await setTeamEntitlements(db, team.id, {
      ...UNLIMITED_ENTITLEMENTS,
      features: { ...UNLIMITED_ENTITLEMENTS.features, reportScheduling: false }
    });
  }
  const [project] = await db
    .insert(projects)
    .values({
      slug: `project-${seq}`,
      name: 'Acme Logistics',
      team: team.id,
      timezone: TIMEZONE,
      dateCreated: new Date('2026-01-01T00:00:00Z')
    })
    .returning({ id: projects.id });
  return project.id;
}

async function seedTemplate(
  project: string,
  opts: {
    period?: Period;
    scheduled?: boolean;
    dateScheduled?: Date | null;
    portal?: string;
    portals?: string[];
    allPortals?: boolean;
    deleted?: boolean;
    recipients?: { portalMembers?: boolean; teamMembers?: string[] };
  } = {}
) {
  const [template] = await db
    .insert(reportTemplates)
    .values({
      project,
      name: 'Monthly health',
      scheduled: opts.scheduled ?? true,
      dateScheduled:
        opts.dateScheduled === undefined
          ? new Date('2026-08-15T00:00:00Z')
          : opts.dateScheduled,
      recipients: opts.recipients ?? {},
      dateDeleted: opts.deleted ? new Date() : null
    })
    .returning({ id: reportTemplates.id });
  const definition = defaultTemplate('monthly_health').definition;
  await db.insert(reportTemplateVersions).values({
    template: template.id,
    version: 1,
    definition: { ...definition, period: opts.period ?? definition.period }
  });
  await setTemplatePortals(db, template.id, {
    allPortals: opts.allPortals ?? false,
    portals: opts.portals ?? (opts.portal ? [opts.portal] : [])
  });
  return template.id;
}

// `lateWriteOn`: a day written to since, so not final.
async function rollUp(
  project: string,
  range: DateRange,
  opts: { lateWriteOn?: string } = {}
) {
  await db.insert(projectSummaryDays).values(
    eachDay(range).map((date) => ({
      project,
      date,
      rollCount: 1,
      dateRolled: new Date('2026-10-01T01:00:00Z'),
      timezone: TIMEZONE,
      lateWriteAt:
        date === opts.lateWriteOn ? new Date('2026-10-01T02:00:00Z') : null
    }))
  );
}

async function scheduledReports(template: string) {
  return db
    .select()
    .from(reports)
    .where(and(eq(reports.template, template), eq(reports.scheduled, true)));
}

describe('queueScheduledReports', () => {
  it("queues last month's report once its days are final, and only once", async () => {
    const project = await seedProject();
    await rollUp(project, { start: AUGUST.start, end: SEPTEMBER.end });
    const template = await seedTemplate(project);

    await queueScheduledReports(db, NOW);
    const [row] = await scheduledReports(template);
    assert.equal(row.status, 'pending');
    assert.equal(row.triggeredBy, null);
    assert.equal(row.periodStart.toISOString(), SEPTEMBER_START.toISOString());
    assert.equal(row.periodEnd.toISOString(), SEPTEMBER_END.toISOString());

    // Later runs that day find it already queued.
    await queueScheduledReports(db, NOW);
    assert.equal((await scheduledReports(template)).length, 1);
  });

  it("doesn't send a period's report again once it's been deleted", async () => {
    const project = await seedProject();
    await rollUp(project, { start: '2026-08-01', end: '2026-09-30' });
    const [acme] = await insertPortals(db, [
      { project, team: teamOf(project), name: 'Acme', slug: 'acme' }
    ]);
    const forTeam = await seedTemplate(project);
    const forPortal = await seedTemplate(project, { portal: acme.id });
    assert.equal(await queueScheduledReports(db, NOW), 2);

    await removeReports(db, eq(reports.project, project));
    assert.equal(await queueScheduledReports(db, NOW), 0);
    assert.deepEqual(await scheduledReports(forTeam), []);
    assert.deepEqual(await scheduledReports(forPortal), []);
  });

  it('queues last week on Monday for a weekly template', async () => {
    const project = await seedProject();
    await rollUp(project, { start: '2026-09-21', end: '2026-10-04' });
    const template = await seedTemplate(project, {
      period: { kind: 'previous_week' }
    });
    // Monday 5 October, 07:00 in London.
    await queueScheduledReports(db, new Date('2026-10-05T06:00:00Z'));
    const [row] = await scheduledReports(template);
    assert.equal(
      row.periodStart.toISOString(),
      new Date('2026-09-27T23:00:00Z').toISOString()
    );
  });

  it("waits while a day of the period, or the previous one, isn't final", async () => {
    const project = await seedProject();
    // The 30th isn't rolled up yet.
    await rollUp(project, { start: AUGUST.start, end: '2026-09-29' });
    const template = await seedTemplate(project);
    await queueScheduledReports(db, NOW);
    assert.equal((await scheduledReports(template)).length, 0);

    await rollUp(project, { start: '2026-09-30', end: '2026-09-30' });
    // A late write in August: its comparisons could still change.
    await db
      .update(projectSummaryDays)
      .set({ lateWriteAt: new Date('2026-10-01T03:00:00Z') })
      .where(
        and(
          eq(projectSummaryDays.project, project),
          eq(projectSummaryDays.date, '2026-08-20')
        )
      );
    await queueScheduledReports(db, NOW);
    assert.equal((await scheduledReports(template)).length, 0);

    // Re-rolled after the late write: final again.
    await db
      .update(projectSummaryDays)
      .set({ dateRolled: new Date('2026-10-01T04:00:00Z') })
      .where(
        and(
          eq(projectSummaryDays.project, project),
          eq(projectSummaryDays.date, '2026-08-20')
        )
      );
    await queueScheduledReports(db, NOW);
    assert.equal((await scheduledReports(template)).length, 1);
  });

  it("waits while a portal's rows are being rebuilt", async () => {
    const project = await seedProject();
    await rollUp(project, { start: AUGUST.start, end: SEPTEMBER.end });
    const [portal] = await insertPortals(db, {
      project,
      team: teamOf(project),
      name: 'Acme',
      slug: 'acme',
      rollupsRebuildAt: new Date('2026-10-01T05:00:00Z'),
      rollupsRebuildFrom: AUGUST.start
    });
    const template = await seedTemplate(project, { portal: portal.id });
    await queueScheduledReports(db, NOW);
    assert.equal((await scheduledReports(template)).length, 0);
  });

  it('queues one report per portal, each when its own days are ready', async () => {
    const project = await seedProject();
    await rollUp(project, { start: AUGUST.start, end: SEPTEMBER.end });
    const portal = async (
      name: string,
      rebuilding = false,
      metadataFilter: Record<string, string> | null = null
    ) =>
      (
        await insertPortals(db, {
          project,
          team: teamOf(project),
          name,
          slug: name.toLowerCase(),
          metadataFilter,
          ...(rebuilding && {
            rollupsRebuildAt: new Date('2026-10-01T05:00:00Z'),
            rollupsRebuildFrom: AUGUST.start
          })
        })
      )[0].id;
    const acme = await portal('Acme', false, { Client: 'ACME' });
    const globex = await portal('Globex');
    const initech = await portal('Initech', true);
    const template = await seedTemplate(project, {
      portals: [acme, globex, initech]
    });

    assert.equal(await queueScheduledReports(db, NOW), 2);
    const queued = await scheduledReports(template);
    assert.deepEqual(queued.map((r) => r.portal).sort(), [acme, globex].sort());
    assert.deepEqual(
      (
        queued.find((r) => r.portal === acme)!.resolvedFilter as {
          portal: unknown;
        }
      ).portal,
      { metadataFilter: { Client: 'ACME' }, sharedWorkflows: [] }
    );
    // Once each; Initech's once its rows are rebuilt.
    assert.equal(await queueScheduledReports(db, NOW), 0);
    await db
      .update(portalProjects)
      .set({ rollupsRebuildAt: null, rollupsRebuildFrom: null })
      .where(eq(portalProjects.id, initech));
    assert.equal(await queueScheduledReports(db, NOW), 1);
  });

  it('queues one for every portal of the project, and none without one', async () => {
    const project = await seedProject();
    await rollUp(project, { start: AUGUST.start, end: SEPTEMBER.end });
    const template = await seedTemplate(project, { allPortals: true });
    assert.equal(await queueScheduledReports(db, NOW), 0);
    for (const name of ['Acme', 'Globex']) {
      await insertPortals(db, {
        project,
        team: teamOf(project),
        name,
        slug: name.toLowerCase()
      });
    }
    assert.equal(await queueScheduledReports(db, NOW), 2);
    assert.equal((await scheduledReports(template)).length, 2);
  });

  it("schedules the rest when one template can't be", async () => {
    const broken = await seedProject();
    await db
      .update(projects)
      .set({ timezone: 'Not/AZone' })
      .where(eq(projects.id, broken));
    await seedTemplate(broken);
    const project = await seedProject();
    await rollUp(project, { start: AUGUST.start, end: SEPTEMBER.end });
    const template = await seedTemplate(project);

    await queueScheduledReports(db, NOW);
    assert.equal((await scheduledReports(template)).length, 1);
  });

  it('leaves out what it should never send', async () => {
    const project = await seedProject();
    await rollUp(project, { start: AUGUST.start, end: SEPTEMBER.end });
    const skipped = [
      await seedTemplate(project, { scheduled: false }),
      await seedTemplate(project, { deleted: true }),
      // Turned on after September ended: September isn't sent.
      await seedTemplate(project, {
        dateScheduled: new Date('2026-10-01T05:00:00Z')
      }),
      // On demand only.
      await seedTemplate(project, { period: { kind: 'last_n_days', days: 30 } })
    ];
    const withoutScheduling = await seedProject({ scheduling: false });
    await rollUp(withoutScheduling, {
      start: AUGUST.start,
      end: SEPTEMBER.end
    });
    skipped.push(await seedTemplate(withoutScheduling));

    await queueScheduledReports(db, NOW);
    for (const template of skipped) {
      assert.equal((await scheduledReports(template)).length, 0);
    }
  });
});

describe('queueDeliveries', () => {
  const snapshot = {
    attentionCount: 1,
    blocks: [
      { id: 'cover', type: 'cover', title: 'Monthly health report' },
      {
        id: 'attention',
        type: 'needs_attention',
        items: [
          {
            kind: 'threshold',
            severity: 'critical',
            title: 'Invoice processing',
            detail: 'Failure rate 6.1%, over 5%'
          }
        ]
      }
    ]
  } as unknown as ReportSnapshot;
  const store = {
    async get(key: string) {
      if (key !== 'reports/snapshot.json') {
        throw new Error(`No such file: ${key}`);
      }
      return JSON.stringify(snapshot);
    }
  };

  let project: string;
  let portal: string;
  let teamPortal: string;

  beforeEach(async () => {
    project = await seedProject();
    [{ id: teamPortal }] = await db
      .insert(portals)
      .values({ team: teamOf(project), name: 'Acme Corp', slug: `acme-${seq}` })
      .returning({ id: portals.id });
    [{ id: portal }] = await db
      .insert(portalProjects)
      .values({
        portal: teamPortal,
        project,
        team: teamOf(project),
        label: 'Acme Corp',
        slug: 'acme'
      })
      .returning({ id: portalProjects.id });
    await db
      .insert(portalMembers)
      .values({ portal: teamPortal, user: people.client });
  });

  async function seedReport(
    template: string,
    opts: {
      status: 'complete' | 'failed' | 'pending';
      scheduled?: boolean;
      portal?: string | null;
      snapshotPath?: string;
    }
  ) {
    const [row] = await db
      .insert(reports)
      .values({
        project,
        template,
        templateVersion: 1,
        portal: opts.portal ?? null,
        status: opts.status,
        scheduled: opts.scheduled ?? true,
        periodStart: SEPTEMBER_START,
        periodEnd: SEPTEMBER_END,
        timezone: TIMEZONE,
        resolvedFilter: {},
        final: true,
        snapshotPath:
          opts.status === 'complete'
            ? (opts.snapshotPath ?? 'reports/snapshot.json')
            : null
      })
      .returning({ id: reports.id });
    return row.id;
  }

  async function deliveriesOf(report: string) {
    const rows = await db
      .select()
      .from(reportDeliveries)
      .where(eq(reportDeliveries.report, report));
    return rows
      .map((r) => ({
        email: r.email,
        audience: r.audience,
        payload: r.payload as DeliveryPayload
      }))
      .sort((a, b) => a.email.localeCompare(b.email));
  }

  it("emails a complete report's chosen team members and its portal's members", async () => {
    const template = await seedTemplate(project, {
      portal,
      recipients: {
        portalMembers: true,
        // The outsider isn't on the team (any more): left out.
        teamMembers: [people.owner, people.developer, people.outsider]
      }
    });
    const report = await seedReport(template, { status: 'complete', portal });

    await queueDeliveries({ db, store }, NOW);
    const sent = await deliveriesOf(report);
    assert.deepEqual(
      sent.map((d) => [d.email, d.audience]),
      [
        ['client@example.com', 'portal'],
        ['developer@example.com', 'team'],
        ['owner@example.com', 'team']
      ]
    );
    const team = sent.find((d) => d.audience === 'team')!.payload;
    assert.deepEqual(team, {
      reportId: report,
      teamSlug: `team-${seq}`,
      projectSlug: `project-${seq}`,
      portalSlug: `acme-${seq}`,
      portalProjectSlug: 'acme',
      teamName: 'Northwind',
      subject: 'Acme Corp',
      title: 'Monthly health report',
      period: 'September 2026',
      attentionCount: 1,
      attention: [
        {
          severity: 'critical',
          title: 'Invoice processing',
          detail: 'Failure rate 6.1%, over 5%'
        }
      ]
    });
    // A portal member gets the count, not the items.
    const client = sent.find((d) => d.audience === 'portal')!.payload;
    assert.equal(client.attentionCount, 1);
    assert.deepEqual(client.attention, []);

    // Queued once.
    await queueDeliveries({ db, store }, NOW);
    assert.equal((await deliveriesOf(report)).length, 3);
  });

  it('names the service in the subject when the portal shows several', async () => {
    const [{ id: other }] = await db
      .insert(projects)
      .values({
        slug: `payments-${seq}`,
        name: 'Payments',
        team: teamOf(project)
      })
      .returning({ id: projects.id });
    await db.insert(portalProjects).values({
      portal: teamPortal,
      project: other,
      team: teamOf(project),
      label: 'Payments platform',
      slug: 'payments'
    });
    await db
      .update(portalProjects)
      .set({ label: 'Booking app' })
      .where(eq(portalProjects.id, portal));
    const template = await seedTemplate(project, {
      portal,
      recipients: { portalMembers: true }
    });
    const report = await seedReport(template, { status: 'complete', portal });
    await queueDeliveries({ db, store }, NOW);
    const [delivery] = await deliveriesOf(report);
    assert.equal(delivery.payload.subject, 'Acme Corp: Booking app');
    assert.equal(delivery.payload.portalProjectSlug, 'acme');
  });

  it("leaves the portal's members out unless they're chosen", async () => {
    const template = await seedTemplate(project, {
      portal,
      recipients: { teamMembers: [people.developer] }
    });
    const report = await seedReport(template, { status: 'complete', portal });
    await queueDeliveries({ db, store }, NOW);
    assert.deepEqual(
      (await deliveriesOf(report)).map((d) => d.email),
      ['developer@example.com']
    );
  });

  it("leaves a report whose snapshot can't be read for the next run, without holding up others", async () => {
    const recipients = { teamMembers: [people.developer] };
    const unreadable = await seedReport(
      await seedTemplate(project, { recipients }),
      { status: 'complete', snapshotPath: 'reports/missing.json' }
    );
    const readable = await seedReport(
      await seedTemplate(project, { recipients }),
      { status: 'complete' }
    );
    await queueDeliveries({ db, store }, NOW);

    assert.deepEqual(await deliveriesOf(unreadable), []);
    const [row] = await db
      .select({ queued: reports.dateDeliveriesQueued })
      .from(reports)
      .where(eq(reports.id, unreadable));
    assert.equal(row.queued, null);
    assert.equal((await deliveriesOf(readable)).length, 1);
  });

  it('sends nothing for on-demand, failed or unfinished reports', async () => {
    const recipients = { teamMembers: [people.developer] };
    const template = await seedTemplate(project, { recipients });
    const failed = await seedReport(
      await seedTemplate(project, { recipients }),
      { status: 'failed' }
    );
    const onDemand = await seedReport(template, {
      status: 'complete',
      scheduled: false
    });
    const pending = await seedReport(template, { status: 'pending' });
    await queueDeliveries({ db, store }, NOW);
    assert.deepEqual(await deliveriesOf(onDemand), []);
    assert.deepEqual(await deliveriesOf(failed), []);
    assert.deepEqual(await deliveriesOf(pending), []);
  });
});
