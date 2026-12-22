import { isDeepStrictEqual } from 'node:util';
import {
  and,
  count,
  desc,
  eq,
  gt,
  gte,
  inArray,
  isNull,
  lt,
  max,
  ne,
  or,
  sql
} from 'drizzle-orm';
import { alias, type AnyPgColumn } from 'drizzle-orm/pg-core';
import { GetObjectCommand } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import {
  allowedReportRetention,
  getTeamEntitlements,
  loadRecordSets,
  portalApiKeys,
  portalProjects,
  portals,
  projectExceptionLog,
  projectTraceSummaries,
  projects,
  reportDeliveries,
  reportFiles,
  reportLabelKind,
  reportLabels,
  reportRetention,
  reportTemplatePortals,
  reportTemplateVersions,
  reportTemplates,
  reportRetentionFor,
  reports,
  teamMembers,
  teams,
  UNLIMITED_ENTITLEMENTS,
  viewProblems,
  visibleFields,
  type Db,
  type Entitlements,
  type LoadedRecordSet,
  type RecordSetDefinition,
  type View,
  type ViewScope,
  users
} from 'db';
import {
  DEFAULT_TEMPLATES,
  ReportCannotGenerate,
  createReports,
  definitionProblems,
  setTemplatePortals,
  templatePortals,
  isSchedulable,
  withEntitledBlocks,
  type DefaultTemplate,
  type DeliveryAudience,
  type ReportSnapshot,
  type TemplateDefinition
} from 'reports';

import ApiError from '@/ApiError';
import {
  featureUnavailableMessage,
  reportRetentionUnavailableMessage
} from '@/plugins';
import db from './database';
import logger from './logger';
import { deleteReportFiles, reportPrefix } from './reportFiles';
import { nudgeReportWorker } from './reportWorker';
import { presigningS3, s3 } from './s3';

const MAX_TEMPLATES_PER_PROJECT = 25;
const MAX_TEMPLATE_NAME = 100;
const MAX_GENERATIONS_PER_HOUR = 20;
const DOWNLOAD_URL_TTL_SECONDS = 5 * 60;

export type Retention = (typeof reportRetention.enumValues)[number];

function requireBucket(): string {
  const bucket = process.env.ASSETS_BUCKET;
  if (!bucket) {
    throw new Error('ASSETS_BUCKET not set');
  }
  return bucket;
}

const nameOf = (u: { firstName: AnyPgColumn; lastName: AnyPgColumn }) =>
  sql<
    string | null
  >`nullif(trim(concat_ws(' ', ${u.firstName}, ${u.lastName})), '')`;
const fullName = nameOf(users);

const deleters = alias(users, 'deleters');

const replacements = alias(reports, 'replacements');

// Names only: any team member can scope a template, but portals are managed
// by owners and admins. Keyed by portal_projects id, which reports are kept by.
export async function listReportPortals(projectId: string) {
  return db
    .select({ id: portalProjects.id, name: portals.name })
    .from(portalProjects)
    .innerJoin(portals, eq(portals.id, portalProjects.portal))
    .where(eq(portalProjects.project, projectId))
    .orderBy(portals.name);
}

export function listDefaultTemplates() {
  return DEFAULT_TEMPLATES.map(({ key, name, description }) => ({
    key,
    name,
    description
  }));
}

export const DEFAULT_TEMPLATE_KEYS = DEFAULT_TEMPLATES.map((t) => t.key) as [
  DefaultTemplate['key'],
  ...DefaultTemplate['key'][]
];

function portalNames(list: { id: string; name: string }[]) {
  return list.map(({ id, name }) => ({ id, name }));
}

export async function listTemplates(projectId: string) {
  const latest = db
    .selectDistinctOn([reports.template], {
      template: reports.template,
      id: reports.id,
      status: reports.status,
      attentionCount: reports.attentionCount,
      dateCreated: reports.dateCreated
    })
    .from(reports)
    .where(and(eq(reports.project, projectId), isNull(reports.dateDeleted)))
    .orderBy(reports.template, desc(reports.dateCreated))
    .as('latest');

  const rows = await db
    .select({
      id: reportTemplates.id,
      name: reportTemplates.name,
      description: reportTemplates.description,
      project: reportTemplates.project,
      allPortals: reportTemplates.allPortals,
      scheduled: reportTemplates.scheduled,
      retention: reportTemplates.retention,
      period: sql<
        TemplateDefinition['period']
      >`${reportTemplateVersions.definition}->'period'`,
      dateUpdated: reportTemplates.dateUpdated,
      lastReportId: latest.id,
      lastReportStatus: latest.status,
      lastReportAttentionCount: latest.attentionCount,
      lastReportDate: latest.dateCreated
    })
    .from(reportTemplates)
    .innerJoin(
      reportTemplateVersions,
      and(
        eq(reportTemplateVersions.template, reportTemplates.id),
        eq(reportTemplateVersions.version, reportTemplates.currentVersion)
      )
    )
    .leftJoin(latest, eq(latest.template, reportTemplates.id))
    .where(
      and(
        eq(reportTemplates.project, projectId),
        isNull(reportTemplates.dateDeleted)
      )
    )
    .orderBy(reportTemplates.name);

  const audiences = await templatePortals(db, rows);
  return rows.map(
    ({
      project: _,
      lastReportId,
      lastReportStatus,
      lastReportAttentionCount,
      lastReportDate,
      ...template
    }) => ({
      ...template,
      portals: portalNames(audiences.get(template.id)!),
      lastReport: lastReportId
        ? {
            id: lastReportId,
            status: lastReportStatus,
            attentionCount: lastReportAttentionCount,
            dateCreated: lastReportDate
          }
        : null
    })
  );
}

export async function getTemplate(projectId: string, templateId: string) {
  const [row] = await db
    .select({
      id: reportTemplates.id,
      name: reportTemplates.name,
      description: reportTemplates.description,
      allPortals: reportTemplates.allPortals,
      scheduled: reportTemplates.scheduled,
      recipients: reportTemplates.recipients,
      retention: reportTemplates.retention,
      version: reportTemplates.currentVersion,
      definition: reportTemplateVersions.definition,
      dateCreated: reportTemplates.dateCreated,
      dateUpdated: reportTemplates.dateUpdated
    })
    .from(reportTemplates)
    .innerJoin(
      reportTemplateVersions,
      and(
        eq(reportTemplateVersions.template, reportTemplates.id),
        eq(reportTemplateVersions.version, reportTemplates.currentVersion)
      )
    )
    .where(
      and(
        eq(reportTemplates.id, templateId),
        eq(reportTemplates.project, projectId),
        isNull(reportTemplates.dateDeleted)
      )
    );
  if (!row) {
    throw new ApiError('NotFound', 'Report template not found');
  }
  const audiences = await templatePortals(db, [
    { id: row.id, project: projectId, allPortals: row.allPortals }
  ]);
  return {
    ...row,
    portals: portalNames(audiences.get(row.id)!),
    definition: row.definition as TemplateDefinition
  };
}

async function liveTemplate(projectId: string, templateId: string) {
  const [row] = await db
    .select({
      id: reportTemplates.id,
      currentVersion: reportTemplates.currentVersion
    })
    .from(reportTemplates)
    .where(
      and(
        eq(reportTemplates.id, templateId),
        eq(reportTemplates.project, projectId),
        isNull(reportTemplates.dateDeleted)
      )
    );
  if (!row) {
    throw new ApiError('NotFound', 'Report template not found');
  }
  return row;
}

async function versionRows(
  template: { id: string; currentVersion: number },
  opts: { version?: number; before?: number; limit?: number }
) {
  const reportCounts = db
    .select({
      version: reports.templateVersion,
      count: count().as('count')
    })
    .from(reports)
    .where(eq(reports.template, template.id))
    .groupBy(reports.templateVersion)
    .as('report_counts');
  const query = db
    .select({
      version: reportTemplateVersions.version,
      definition: reportTemplateVersions.definition,
      createdByName: fullName,
      dateCreated: reportTemplateVersions.dateCreated,
      reportCount: sql<number>`coalesce(${reportCounts.count}, 0)::int`
    })
    .from(reportTemplateVersions)
    .leftJoin(users, eq(users.id, reportTemplateVersions.createdBy))
    .leftJoin(
      reportCounts,
      eq(reportCounts.version, reportTemplateVersions.version)
    )
    .where(
      and(
        eq(reportTemplateVersions.template, template.id),
        opts.version === undefined
          ? undefined
          : eq(reportTemplateVersions.version, opts.version),
        opts.before === undefined
          ? undefined
          : lt(reportTemplateVersions.version, opts.before)
      )
    )
    .orderBy(desc(reportTemplateVersions.version));
  const rows = await (opts.limit === undefined
    ? query
    : query.limit(opts.limit));
  return rows.map((row) => ({
    ...row,
    current: row.version === template.currentVersion,
    definition: row.definition as TemplateDefinition
  }));
}

const TEMPLATE_VERSIONS_PAGE = 20;

// Includes the definition of the version before the page's oldest, so its
// changes can be shown too.
export async function listTemplateVersions(
  projectId: string,
  templateId: string,
  opts: { before?: number; limit?: number } = {}
) {
  const limit = opts.limit ?? TEMPLATE_VERSIONS_PAGE;
  const template = await liveTemplate(projectId, templateId);
  const rows = await versionRows(template, {
    before: opts.before,
    limit: limit + 1
  });
  const versions = rows.slice(0, limit);
  const more = rows.length > limit;
  return {
    versions,
    previousDefinition: more ? rows[limit].definition : null,
    next: more ? versions[versions.length - 1].version : null
  };
}

export async function getTemplateVersion(
  projectId: string,
  templateId: string,
  version: number
) {
  const template = await liveTemplate(projectId, templateId);
  const [row] = await versionRows(template, { version });
  if (!row) {
    throw new ApiError('NotFound', 'Template version not found');
  }
  return row;
}

export async function createTemplateFromDefault(input: {
  projectId: string;
  userId: string;
  key: DefaultTemplate['key'];
}) {
  const source = DEFAULT_TEMPLATES.find((t) => t.key === input.key);
  if (!source) {
    throw new ApiError('BadRequest', 'Unknown default template');
  }

  const id = await insertTemplate({
    projectId: input.projectId,
    userId: input.userId,
    name: source.name,
    description: source.description,
    // A year if entitlements allow it, otherwise the longest they do.
    retention: reportRetentionFor(
      await projectEntitlements(input.projectId),
      '1y'
    ),
    definition: source.definition
  });
  return getTemplate(input.projectId, id);
}

// Starts team-only, so nothing reaches a portal until one is chosen.
export async function duplicateTemplate(input: {
  projectId: string;
  templateId: string;
  userId: string;
}) {
  const source = await getTemplate(input.projectId, input.templateId);
  const entitlements = await projectEntitlements(input.projectId);
  const id = await insertTemplate({
    projectId: input.projectId,
    userId: input.userId,
    name: `${source.name} (copy)`.slice(0, MAX_TEMPLATE_NAME),
    description: source.description,
    // Clamped to current entitlements; records stay with the original.
    retention: reportRetentionFor(entitlements, source.retention),
    definition: withEntitledBlocks(source.definition, entitlements)
  });
  return getTemplate(input.projectId, id);
}

async function projectEntitlements(projectId: string): Promise<Entitlements> {
  const [row] = await db
    .select({ team: projects.team })
    .from(projects)
    .where(eq(projects.id, projectId));
  return row ? getTeamEntitlements(db, row.team) : UNLIMITED_ENTITLEMENTS;
}

async function insertTemplate(input: {
  projectId: string;
  userId: string;
  name: string;
  description: string | null;
  retention?: Retention;
  definition: TemplateDefinition;
}): Promise<string> {
  return db.transaction(async (tx) => {
    // Serialises concurrent creates for the project, so the cap holds.
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtext(${`report_templates:${input.projectId}`}))`
    );
    const [{ n }] = await tx
      .select({ n: count() })
      .from(reportTemplates)
      .where(
        and(
          eq(reportTemplates.project, input.projectId),
          isNull(reportTemplates.dateDeleted)
        )
      );
    if (n >= MAX_TEMPLATES_PER_PROJECT) {
      throw new ApiError(
        'BadRequest',
        `A project can have at most ${MAX_TEMPLATES_PER_PROJECT} report templates`
      );
    }
    const [template] = await tx
      .insert(reportTemplates)
      .values({
        project: input.projectId,
        name: input.name,
        description: input.description,
        retention: input.retention,
        createdBy: input.userId
      })
      .returning({ id: reportTemplates.id });
    await tx.insert(reportTemplateVersions).values({
      template: template.id,
      version: 1,
      definition: input.definition,
      createdBy: input.userId
    });
    return template.id;
  });
}

type Audience = {
  id: string;
  name: string;
  metadataFilter: unknown;
  sharedWorkflows: string[];
};

// A portal template can't use a field its portal may not see, and totals must
// be numbers. An all-portals template covers future portals too, so it can
// only use fields every portal may see.
async function recordsProblems(
  sets: LoadedRecordSet[],
  projectId: string,
  // Empty for team-only.
  audiences: Audience[],
  allPortals: boolean,
  definition: TemplateDefinition,
  // When given, only check records reading this set.
  recordSetId?: string
): Promise<string[]> {
  const checked = (definition.records ?? []).filter(
    (r) => recordSetId === undefined || r.view.recordSet === recordSetId
  );
  if (checked.length === 0) {
    return [];
  }
  const problems = new Set<string>();
  for (const audience of audiences.length > 0 ? audiences : [null]) {
    const scope: ViewScope = {
      project: projectId,
      portal: audience && {
        id: audience.id,
        metadataFilter: audience.metadataFilter as Record<
          string,
          unknown
        > | null,
        sharedWorkflows: audience.sharedWorkflows
      }
    };
    const forWhom =
      audience && audiences.length > 1 ? ` (${audience.name})` : '';
    for (const r of checked) {
      const set = sets.find((s) => s.id === r.view.recordSet);
      if (!set) {
        problems.add(
          `Records "${r.title}" reads a record set that doesn't exist.`
        );
        continue;
      }
      const fields = new Map(set.definition.fields.map((f) => [f.key, f]));
      const visible = new Set(visibleFields(set, scope).map((f) => f.key));
      for (const p of viewProblems(r.view, set, scope)) {
        problems.add(`Records "${r.title}"${forWhom}: ${p}`);
      }
      for (const key of r.totals ?? []) {
        if (!['number', 'money'].includes(fields.get(key)?.type ?? '')) {
          problems.add(
            `Records "${r.title}" can only total number or money fields, not "${key}".`
          );
        } else if (!visible.has(key)) {
          problems.add(
            `Records "${r.title}"${forWhom}: A total uses "${key}", which isn't available in this portal.`
          );
        }
      }
    }
  }
  if (allPortals) {
    for (const r of checked) {
      const set = sets.find((s) => s.id === r.view.recordSet);
      const fields = new Map(set?.definition.fields.map((f) => [f.key, f]));
      const used = new Set([
        ...r.view.columns.map((c) => c.field),
        ...r.view.filters.map((f) => f.field),
        ...r.view.sort.map((s) => s.field),
        ...(r.totals ?? [])
      ]);
      for (const key of used) {
        if (fields.get(key)?.portals !== undefined) {
          problems.add(
            `Records "${r.title}" uses "${key}", which only some portals may see: a template for every portal can only use fields every portal may see.`
          );
        }
      }
    }
  }
  return [...problems];
}

// Re-checks every template reading this record set against its new definition.
export async function recordSetTemplateProblems(
  projectId: string,
  recordSetId: string,
  definition: RecordSetDefinition
): Promise<string[]> {
  const rows = await db
    .select({
      id: reportTemplates.id,
      project: reportTemplates.project,
      name: reportTemplates.name,
      allPortals: reportTemplates.allPortals,
      definition: reportTemplateVersions.definition
    })
    .from(reportTemplates)
    .innerJoin(
      reportTemplateVersions,
      and(
        eq(reportTemplateVersions.template, reportTemplates.id),
        eq(reportTemplateVersions.version, reportTemplates.currentVersion)
      )
    )
    .where(
      and(
        eq(reportTemplates.project, projectId),
        isNull(reportTemplates.dateDeleted)
      )
    );
  const reading = rows.filter((row) =>
    ((row.definition as TemplateDefinition).records ?? []).some(
      (r) => r.view.recordSet === recordSetId
    )
  );
  if (reading.length === 0) {
    return [];
  }
  const [audiences, current] = await Promise.all([
    templatePortals(db, reading),
    loadRecordSets(db, projectId)
  ]);
  const sets = current.map((s) =>
    s.id === recordSetId ? { ...s, definition } : s
  );
  const problems: string[] = [];
  for (const row of reading) {
    for (const problem of await recordsProblems(
      sets,
      projectId,
      audiences.get(row.id)!,
      row.allPortals,
      row.definition as TemplateDefinition,
      recordSetId
    )) {
      problems.push(`${row.name}: ${problem}`);
    }
  }
  return problems;
}

// A changed definition is saved as a new version, so existing reports keep
// pointing at what produced them. Retention and portals apply only to new
// reports, so re-scoping never moves or exposes past ones.
export async function updateTemplate(input: {
  projectId: string;
  templateId: string;
  userId: string;
  name?: string;
  description?: string | null;
  retention?: Retention;
  // None means team-only.
  portals?: string[];
  allPortals?: boolean;
  scheduled?: boolean;
  recipients?: ReportRecipients;
  definition?: TemplateDefinition;
}) {
  if (input.definition) {
    const problems = definitionProblems(input.definition);
    if (problems.length > 0) {
      throw new ApiError('BadRequest', problems.join(' '));
    }
  }
  const retargeted =
    input.portals !== undefined || input.allPortals !== undefined;
  await db.transaction(async (tx) => {
    const chosen = [...new Set(input.portals ?? [])];
    if (chosen.length > 0) {
      const found = await tx
        .select({ id: portalProjects.id })
        .from(portalProjects)
        .where(
          and(
            inArray(portalProjects.id, chosen),
            eq(portalProjects.project, input.projectId)
          )
        );
      if (found.length !== chosen.length) {
        throw new ApiError('BadRequest', 'Portal not found');
      }
    }
    const [current] = await tx
      .select({
        version: reportTemplates.currentVersion,
        allPortals: reportTemplates.allPortals,
        scheduled: reportTemplates.scheduled,
        retention: reportTemplates.retention,
        definition: reportTemplateVersions.definition,
        team: projects.team,
        teamOwner: teams.owner,
        // jsonb comparison ignores key order.
        unchanged: input.definition
          ? sql<boolean>`${reportTemplateVersions.definition} = ${JSON.stringify(input.definition)}::jsonb`
          : sql<boolean>`true`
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
      .innerJoin(teams, eq(teams.id, projects.team))
      .where(
        and(
          eq(reportTemplates.id, input.templateId),
          eq(reportTemplates.project, input.projectId),
          isNull(reportTemplates.dateDeleted)
        )
      )
      .for('update', { of: reportTemplates });
    if (!current) {
      throw new ApiError('NotFound', 'Report template not found');
    }

    // Entitlements are checked only for what changes, so a template still
    // saves after its team loses a feature.
    const entitlements = await getTeamEntitlements(tx, current.team);
    if (
      input.scheduled &&
      !current.scheduled &&
      !entitlements.features.reportScheduling
    ) {
      throw new ApiError(
        'Forbidden',
        featureUnavailableMessage('reportScheduling')
      );
    }
    if (
      input.retention &&
      input.retention !== current.retention &&
      !allowedReportRetention(entitlements).includes(input.retention)
    ) {
      throw new ApiError(
        'Forbidden',
        reportRetentionUnavailableMessage(input.retention)
      );
    }

    // Checked against the final period, so a schedule can't be left on one
    // it can't follow.
    const scheduled = input.scheduled ?? current.scheduled;
    const definition =
      input.definition ?? (current.definition as TemplateDefinition);
    if (scheduled && !isSchedulable(definition.period)) {
      throw new ApiError(
        'BadRequest',
        'Only templates for the previous week or previous month can be sent on a schedule.'
      );
    }
    const allPortals = input.allPortals ?? current.allPortals;
    const portalIds = allPortals
      ? []
      : (input.portals ??
        (
          await tx
            .select({ portal: reportTemplatePortals.portal })
            .from(reportTemplatePortals)
            .where(eq(reportTemplatePortals.template, input.templateId))
        ).map((r) => r.portal));
    const audiences =
      allPortals || portalIds.length > 0
        ? await tx
            .select({
              id: portalProjects.id,
              name: portals.name,
              metadataFilter: portalProjects.metadataFilter,
              sharedWorkflows: portalProjects.sharedWorkflows
            })
            .from(portalProjects)
            .innerJoin(portals, eq(portals.id, portalProjects.portal))
            .where(
              allPortals
                ? eq(portalProjects.project, input.projectId)
                : inArray(portalProjects.id, portalIds)
            )
            .orderBy(portals.name)
        : [];
    if (input.definition || retargeted) {
      // Only new or changed records: a team that loses the feature keeps the
      // template's, though they're left out of its reports.
      const kept = (current.definition as TemplateDefinition).records ?? [];
      if (
        input.definition &&
        !entitlements.features.auditRecords &&
        (definition.records ?? []).some(
          (r) => !kept.some((k) => isDeepStrictEqual(r, k))
        )
      ) {
        throw new ApiError(
          'Forbidden',
          featureUnavailableMessage('auditRecords')
        );
      }
      const problems = await recordsProblems(
        await loadRecordSets(tx, input.projectId),
        input.projectId,
        audiences,
        allPortals,
        definition
      );
      if (problems.length > 0) {
        throw new ApiError('BadRequest', problems.join(' '));
      }
    }
    const recipients = input.recipients && {
      portalMembers: input.recipients.portalMembers,
      teamMembers: await onTheTeam(
        tx,
        current.team,
        current.teamOwner,
        input.recipients.teamMembers
      )
    };

    let version = current.version;
    if (input.definition && !current.unchanged) {
      version += 1;
      await tx.insert(reportTemplateVersions).values({
        template: input.templateId,
        version,
        definition: input.definition,
        createdBy: input.userId
      });
    }
    await tx
      .update(reportTemplates)
      .set({
        name: input.name,
        description: input.description,
        retention: input.retention,
        scheduled: input.scheduled,
        // Periods that ended before the schedule was turned on aren't sent.
        dateScheduled:
          input.scheduled && !current.scheduled ? new Date() : undefined,
        recipients,
        currentVersion: version,
        dateUpdated: new Date()
      })
      .where(eq(reportTemplates.id, input.templateId));
    if (retargeted) {
      await setTemplatePortals(tx as unknown as Db, input.templateId, {
        allPortals,
        portals: portalIds
      });
    }
  });
  return getTemplate(input.projectId, input.templateId);
}

export type ReportRecipients = {
  portalMembers: boolean;
  teamMembers: string[];
};

// Non-members are dropped rather than refused, so a template saved with
// someone who has since left still saves. The worker re-checks on send.
async function onTheTeam(
  tx: Pick<typeof db, 'select'>,
  team: string,
  owner: string,
  userIds: string[]
): Promise<string[]> {
  const unique = [...new Set(userIds)];
  const others = unique.filter((id) => id !== owner);
  const members =
    others.length === 0
      ? []
      : await tx
          .select({ user: teamMembers.user })
          .from(teamMembers)
          .where(
            and(eq(teamMembers.team, team), inArray(teamMembers.user, others))
          );
  const onTeam = new Set([owner, ...members.map((m) => m.user)]);
  return unique.filter((id) => onTeam.has(id));
}

// Soft delete: issued reports keep referencing the template. With
// `reportsDeletedBy`, each report is deleted as deleteReport does (row and
// hashes kept). Refused while any is still generating.
export async function deleteTemplate(
  projectId: string,
  templateId: string,
  opts: { reportsDeletedBy?: string } = {}
) {
  const toDelete = opts.reportsDeletedBy
    ? await db
        .select({ id: reports.id, status: reports.status })
        .from(reports)
        .where(
          and(
            eq(reports.project, projectId),
            eq(reports.template, templateId),
            isNull(reports.dateDeleted)
          )
        )
    : [];
  if (toDelete.some((r) => r.status === 'pending')) {
    throw new ApiError(
      'BadRequest',
      "A report from this template is still being generated, so its reports can't be deleted yet. Try again in a minute."
    );
  }

  const deleted = await db
    .update(reportTemplates)
    .set({ dateDeleted: new Date() })
    .where(
      and(
        eq(reportTemplates.id, templateId),
        eq(reportTemplates.project, projectId),
        isNull(reportTemplates.dateDeleted)
      )
    )
    .returning({ id: reportTemplates.id });
  if (deleted.length === 0) {
    throw new ApiError('NotFound', 'Report template not found');
  }
  for (const report of toDelete) {
    try {
      await deleteReport({
        projectId,
        reportId: report.id,
        userId: opts.reportsDeletedBy!
      });
    } catch (err) {
      // Deleted concurrently; not worth failing the rest over.
      if (!(err instanceof ApiError)) {
        throw err;
      }
      logger.warn('Left report of deleted template', {
        reportId: report.id,
        templateId,
        err
      });
    }
  }
}

export async function requestReport(input: {
  projectId: string;
  templateId: string;
  userId: string;
}) {
  const template = await getTemplate(input.projectId, input.templateId);
  return queueReport({
    ...input,
    reports: Math.max(template.portals.length, 1)
  });
}

// The new report supersedes the old; neither is ever changed.
export async function regenerateReport(input: {
  projectId: string;
  reportId: string;
  userId: string;
}) {
  const { report } = await getReportRow(input.projectId, input.reportId);
  if (report.kind === 'export' || !report.template) {
    throw new ApiError(
      'BadRequest',
      "An export can't be regenerated. Export the view again instead."
    );
  }
  return queueReport({
    projectId: input.projectId,
    templateId: report.template,
    userId: input.userId,
    regenerate: report.id,
    reports: 1
  });
}

// The pending rows are the worker's queue. Enforces the hourly on-demand
// limit. Returns the first report (the team's, or the first portal's by name).
async function queueReport(input: {
  projectId: string;
  templateId: string;
  userId: string;
  regenerate?: string;
  reports: number;
}) {
  const [{ n }] = await db
    .select({ n: count() })
    .from(reports)
    .where(
      and(
        eq(reports.project, input.projectId),
        // Exports have their own limits (services/exports.ts).
        eq(reports.kind, 'summary'),
        eq(reports.scheduled, false),
        gt(reports.dateCreated, sql`now() - interval '1 hour'`)
      )
    );
  if (n + input.reports > MAX_GENERATIONS_PER_HOUR) {
    throw new ApiError(
      'BadRequest',
      input.reports > 1
        ? `A project can generate at most ${MAX_GENERATIONS_PER_HOUR} reports an hour, and this template makes ${input.reports}`
        : `A project can generate at most ${MAX_GENERATIONS_PER_HOUR} reports an hour`
    );
  }

  let reportIds: string[];
  try {
    reportIds = await createReports(db, {
      templateId: input.templateId,
      triggeredBy: input.userId,
      regenerate: input.regenerate
    });
  } catch (err) {
    if (err instanceof ReportCannotGenerate) {
      throw new ApiError('BadRequest', err.message);
    }
    throw err;
  }

  // Only a head start: the worker's next scheduled run picks it up anyway.
  await nudgeReportWorker().catch((err: unknown) =>
    logger.warn("Couldn't start the report worker", { err })
  );
  return getReportRow(input.projectId, reportIds[0]);
}

// Exports have no template; they're named after their saved view.
const reportName = sql<string>`coalesce(${reportTemplates.name}, ${reports.definition}->>'name', 'Export')`;

const reportColumns = {
  id: reports.id,
  kind: reports.kind,
  template: reports.template,
  templateName: reportName,
  templateDeleted: sql<boolean>`${reportTemplates.dateDeleted} IS NOT NULL`,
  templateVersion: reports.templateVersion,
  portal: reports.portal,
  portalName: portals.name,
  supersedes: reports.supersedes,
  status: reports.status,
  scheduled: reports.scheduled,
  triggeredBy: reports.triggeredBy,
  triggeredByName: fullName,
  // Portal API export: the key's name, until the key is revoked.
  triggeredByApiKeyName: sql<string | null>`(
    SELECT ${portalApiKeys.name} FROM ${portalApiKeys}
    WHERE ${portalApiKeys.id} = ${reports.triggeredByApiKey}
  )`,
  periodStart: reports.periodStart,
  periodEnd: reports.periodEnd,
  timezone: reports.timezone,
  final: reports.final,
  // Late data has changed figures since generation (team only).
  dateFiguresChanged: reports.dateFiguresChanged,
  snapshotHash: reports.snapshotHash,
  pdfHash: reports.pdfHash,
  attentionCount: reports.attentionCount,
  errorMessage: reports.errorMessage,
  dateCreated: reports.dateCreated,
  dateExpires: reports.dateExpires,
  dateDeleted: reports.dateDeleted,
  deletedByName: nameOf(deleters)
};

export async function listReports(
  projectId: string,
  opts: { templateId?: string; portal?: string | null } = {}
) {
  return db
    .select(reportColumns)
    .from(reports)
    .leftJoin(reportTemplates, eq(reportTemplates.id, reports.template))
    .leftJoin(portalProjects, eq(portalProjects.id, reports.portal))
    .leftJoin(portals, eq(portals.id, portalProjects.portal))
    .leftJoin(users, eq(users.id, reports.triggeredBy))
    .leftJoin(deleters, eq(deleters.id, reports.deletedBy))
    .where(
      and(
        eq(reports.project, projectId),
        opts.templateId ? eq(reports.template, opts.templateId) : undefined,
        opts.portal === undefined
          ? undefined
          : opts.portal === null
            ? isNull(reports.portal)
            : eq(reports.portal, opts.portal)
      )
    )
    .orderBy(desc(reports.dateCreated))
    .limit(200);
}

async function getReportRow(projectId: string, reportId: string) {
  const [row] = await db
    .select({
      ...reportColumns,
      snapshotPath: reports.snapshotPath,
      pdfPath: reports.pdfPath
    })
    .from(reports)
    .leftJoin(reportTemplates, eq(reportTemplates.id, reports.template))
    .leftJoin(portalProjects, eq(portalProjects.id, reports.portal))
    .leftJoin(portals, eq(portals.id, portalProjects.portal))
    .leftJoin(users, eq(users.id, reports.triggeredBy))
    .leftJoin(deleters, eq(deleters.id, reports.deletedBy))
    .where(and(eq(reports.id, reportId), eq(reports.project, projectId)));
  if (!row) {
    throw new ApiError('NotFound', 'Report not found');
  }
  const { snapshotPath, pdfPath, ...report } = row;
  const expired = !!row.dateExpires && row.dateExpires <= new Date();
  return {
    report: { ...report, expired },
    files: expired || row.dateDeleted ? null : { snapshotPath, pdfPath }
  };
}

async function readSnapshot(snapshotPath: string): Promise<ReportSnapshot> {
  const object = await s3.send(
    new GetObjectCommand({ Bucket: requireBucket(), Key: snapshotPath })
  );
  return JSON.parse(await object.Body!.transformToString()) as ReportSnapshot;
}

export async function viewReport(input: {
  projectId: string;
  reportId: string;
}) {
  const { report, files } = await getReportRow(input.projectId, input.reportId);
  let snapshot: ReportSnapshot | null = null;
  if (report.status === 'complete' && files?.snapshotPath) {
    snapshot = await readSnapshot(files.snapshotPath);
  }
  const deliveries = await db
    .select({
      email: reportDeliveries.email,
      name: fullName,
      audience: reportDeliveries.audience,
      status: reportDeliveries.status,
      dateSent: reportDeliveries.dateSent
    })
    .from(reportDeliveries)
    .leftJoin(users, eq(users.id, reportDeliveries.user))
    .where(eq(reportDeliveries.report, input.reportId))
    .orderBy(desc(reportDeliveries.audience), reportDeliveries.email);
  return {
    ...report,
    snapshot,
    files: await listIssuedFiles(input.reportId, files !== null),
    deliveries: deliveries.map((d) => ({
      ...d,
      audience: d.audience as DeliveryAudience
    }))
  };
}

async function listIssuedFiles(reportId: string, readable: boolean) {
  const rows = await db
    .select({
      id: reportFiles.id,
      kind: reportFiles.kind,
      block: reportFiles.block,
      sha256: reportFiles.sha256,
      bytes: reportFiles.bytes,
      rows: reportFiles.rows,
      path: reportFiles.path
    })
    .from(reportFiles)
    .where(eq(reportFiles.report, reportId))
    .orderBy(reportFiles.kind, reportFiles.block);
  return rows.map(({ path, ...file }) => ({
    ...file,
    available: readable && path !== null
  }));
}

const FILE_NAMES: Record<string, (id: string) => string> = {
  csv: (id) => `records-${id}.csv`,
  manifest: (id) => `manifest-${id}.json`,
  traces: (id) => `traces-${id}.ndjson.gz`
};

async function signedFileUrl(reportId: string, fileId: string) {
  const [file] = await db
    .select({ kind: reportFiles.kind, path: reportFiles.path })
    .from(reportFiles)
    .where(and(eq(reportFiles.id, fileId), eq(reportFiles.report, reportId)));
  if (!file) {
    throw new ApiError('NotFound', 'File not found');
  }
  if (!file.path) {
    throw new ApiError('BadRequest', 'This file has expired');
  }
  return getSignedUrl(
    presigningS3,
    new GetObjectCommand({
      Bucket: requireBucket(),
      Key: file.path,
      ResponseContentDisposition: `attachment; filename="${FILE_NAMES[file.kind](reportId)}"`
    }),
    { expiresIn: DOWNLOAD_URL_TTL_SECONDS }
  );
}

export async function getReportFileDownloadUrl(input: {
  projectId: string;
  reportId: string;
  fileId: string;
}) {
  const { report, files } = await getReportRow(input.projectId, input.reportId);
  if (report.dateDeleted || !files) {
    throw new ApiError('BadRequest', 'This report has expired or was deleted');
  }
  return signedFileUrl(report.id, input.fileId);
}

// reports/* is never served by the CDN, so this is the only way to the PDF.
export async function getReportDownloadUrl(input: {
  projectId: string;
  reportId: string;
}) {
  const { report, files } = await getReportRow(input.projectId, input.reportId);
  if (report.dateDeleted) {
    throw new ApiError('BadRequest', 'This report was deleted');
  }
  if (report.status !== 'complete') {
    throw new ApiError('BadRequest', 'This report has not been generated yet');
  }
  return signedPdfUrl(report.id, files);
}

async function signedPdfUrl(
  reportId: string,
  files: { pdfPath: string | null } | null
) {
  if (!files?.pdfPath) {
    throw new ApiError('BadRequest', 'This report has expired');
  }
  const url = await getSignedUrl(
    presigningS3,
    new GetObjectCommand({
      Bucket: requireBucket(),
      Key: files.pdfPath,
      ResponseContentDisposition: `attachment; filename="report-${reportId}.pdf"`
    }),
    { expiresIn: DOWNLOAD_URL_TTL_SECONDS }
  );
  return url;
}

// --- Portal reports tab ---
//
// Only complete, undeleted reports, and never who generated one, why another
// failed, or the template's settings.

const portalReportColumns = {
  id: reports.id,
  kind: reports.kind,
  templateName: reportName,
  periodStart: reports.periodStart,
  periodEnd: reports.periodEnd,
  timezone: reports.timezone,
  final: reports.final,
  snapshotHash: reports.snapshotHash,
  pdfHash: reports.pdfHash,
  attentionCount: reports.attentionCount,
  dateCreated: reports.dateCreated,
  dateExpires: reports.dateExpires
};

const portalReportWhere = (projectId: string, portalId: string) =>
  and(
    eq(reports.project, projectId),
    eq(reports.portal, portalId),
    eq(reports.status, 'complete'),
    isNull(reports.dateDeleted)
  );

const isExpired = (dateExpires: Date | null) =>
  !!dateExpires && dateExpires <= new Date();

// Exports are listed from the moment they're requested; summaries once issued.
export type PortalReportStatus =
  'queued' | 'generating' | 'complete' | 'failed';

// Also counts templates scoped to the portal, so the tab can stay hidden until
// there's something to show.
export async function listPortalReports(projectId: string, portalId: string) {
  const [rows, [{ scopedTemplates }]] = await Promise.all([
    db
      .select({
        ...portalReportColumns,
        status: sql<PortalReportStatus>`case
          when ${reports.status} <> 'pending' then ${reports.status}::text
          when ${reports.attempts} > 0 then 'generating'
          else 'queued'
        end`,
        replacedBy: sql<string | null>`(
          SELECT ${replacements.id} FROM ${reports} replacements
          WHERE ${replacements.supersedes} = ${reports.id}
            AND ${replacements.portal} = ${reports.portal}
            AND ${replacements.status} = 'complete'
            AND ${replacements.dateDeleted} IS NULL
          ORDER BY ${replacements.dateCreated} DESC
          LIMIT 1
        )`
      })
      .from(reports)
      .leftJoin(reportTemplates, eq(reportTemplates.id, reports.template))
      .where(
        and(
          eq(reports.project, projectId),
          eq(reports.portal, portalId),
          isNull(reports.dateDeleted),
          // Exports are listed from the start, and are shared by all members:
          // they hold only what the portal's filter shows.
          or(eq(reports.status, 'complete'), eq(reports.kind, 'export'))
        )
      )
      .orderBy(desc(reports.dateCreated))
      .limit(200),
    db
      .select({ scopedTemplates: count() })
      .from(reportTemplates)
      .where(
        and(
          eq(reportTemplates.project, projectId),
          isNull(reportTemplates.dateDeleted),
          or(
            eq(reportTemplates.allPortals, true),
            sql`exists (select 1 from ${reportTemplatePortals} where ${reportTemplatePortals.template} = ${reportTemplates.id} and ${reportTemplatePortals.portal} = ${portalId})`
          )
        )
      )
  ]);
  return {
    reports: rows.map((row) => ({
      ...row,
      expired: isExpired(row.dateExpires)
    })),
    scopedTemplates
  };
}

// Issued, retained and not superseded; never exports. Filtered in SQL so
// `limit` holds.
export async function latestPortalReports(
  projectId: string,
  portalId: string,
  limit: number
) {
  return db
    .select({
      id: reports.id,
      templateName: reportName,
      periodStart: reports.periodStart,
      periodEnd: reports.periodEnd,
      dateCreated: reports.dateCreated,
      // Period not over: figures may still change.
      final: reports.final
    })
    .from(reports)
    .leftJoin(reportTemplates, eq(reportTemplates.id, reports.template))
    .where(
      and(
        portalReportWhere(projectId, portalId),
        ne(reports.kind, 'export'),
        or(isNull(reports.dateExpires), gt(reports.dateExpires, sql`now()`)),
        sql`not exists (
          SELECT 1 FROM ${reports} replacements
          WHERE ${replacements.supersedes} = ${reports.id}
            AND ${replacements.portal} = ${reports.portal}
            AND ${replacements.status} = 'complete'
            AND ${replacements.dateDeleted} IS NULL
        )`
      )
    )
    .orderBy(desc(reports.dateCreated))
    .limit(limit);
}

async function getPortalReportRow(
  projectId: string,
  portalId: string,
  reportId: string
) {
  const [row] = await db
    .select({
      ...portalReportColumns,
      snapshotPath: reports.snapshotPath,
      pdfPath: reports.pdfPath
    })
    .from(reports)
    .leftJoin(reportTemplates, eq(reportTemplates.id, reports.template))
    .where(
      and(eq(reports.id, reportId), portalReportWhere(projectId, portalId))
    );
  if (!row) {
    throw new ApiError('NotFound', 'Report not found');
  }
  const { snapshotPath, pdfPath, ...report } = row;
  const expired = isExpired(row.dateExpires);
  return {
    report: { ...report, expired },
    files: expired ? null : { snapshotPath, pdfPath }
  };
}

export async function viewPortalReport(input: {
  projectId: string;
  portalId: string;
  reportId: string;
}) {
  const { report, files } = await getPortalReportRow(
    input.projectId,
    input.portalId,
    input.reportId
  );
  let snapshot: ReportSnapshot | null = null;
  if (files?.snapshotPath) {
    snapshot = await readSnapshot(files.snapshotPath);
  }
  return {
    ...report,
    snapshot,
    files: await listIssuedFiles(input.reportId, files !== null)
  };
}

export async function getPortalReportFileDownloadUrl(input: {
  projectId: string;
  portalId: string;
  reportId: string;
  fileId: string;
}) {
  const { report, files } = await getPortalReportRow(
    input.projectId,
    input.portalId,
    input.reportId
  );
  if (!files) {
    throw new ApiError('BadRequest', 'This report has expired');
  }
  return signedFileUrl(report.id, input.fileId);
}

export async function getPortalReportDownloadUrl(input: {
  projectId: string;
  portalId: string;
  reportId: string;
}) {
  const { report, files } = await getPortalReportRow(
    input.projectId,
    input.portalId,
    input.reportId
  );
  return signedPdfUrl(report.id, files);
}

// Files go, but the row and hashes stay, marked deleted, so the verify page
// can still vouch for it. Refused while generating, since the worker would
// still finish it. If S3 deletion fails, the purge job retries.
export async function deleteReport(input: {
  projectId: string;
  reportId: string;
  userId: string;
}) {
  const [deleted] = await db
    .update(reports)
    .set({ dateDeleted: new Date(), deletedBy: input.userId })
    .where(
      and(
        eq(reports.id, input.reportId),
        eq(reports.project, input.projectId),
        isNull(reports.dateDeleted),
        ne(reports.status, 'pending')
      )
    )
    .returning({ id: reports.id });
  if (!deleted) {
    const { report } = await getReportRow(input.projectId, input.reportId);
    throw new ApiError(
      'BadRequest',
      report.dateDeleted
        ? 'This report was already deleted'
        : "This report is still being generated, so it can't be deleted yet"
    );
  }
  if (
    await deleteReportFiles([reportPrefix(input.projectId, input.reportId)])
  ) {
    await db
      .update(reports)
      .set({ snapshotPath: null, pdfPath: null })
      .where(eq(reports.id, input.reportId));
  }
}

// For delete dialogs: how many reports are retained and when the last expires
// (null when some are kept forever).
export async function getRetainedReports(
  projectId: string,
  opts: { portalId?: string; templateId?: string } = {}
) {
  const [row] = await db
    .select({
      count: count(),
      forever: sql<boolean>`coalesce(bool_or(${reports.dateExpires} is null), false)`,
      latestExpiry: max(reports.dateExpires)
    })
    .from(reports)
    .where(
      and(
        eq(reports.project, projectId),
        opts.portalId ? eq(reports.portal, opts.portalId) : undefined,
        opts.templateId ? eq(reports.template, opts.templateId) : undefined,
        eq(reports.status, 'complete'),
        isNull(reports.dateDeleted),
        or(isNull(reports.dateExpires), gt(reports.dateExpires, sql`now()`))
      )
    );
  return {
    count: row.count,
    keptForever: row.forever,
    latestExpiry: row.forever ? null : row.latestExpiry
  };
}

export type LabelKind = (typeof reportLabelKind.enumValues)[number];

const LABEL_LOOKBACK_DAYS = 90;
const MAX_LABEL_ROWS = 500;
// Room for everything the Labels screen lists, plus some for things gone quiet.
const MAX_LABELS_PER_PROJECT = 1000;

async function assertProjectPortal(projectId: string, portalId: string) {
  const [portal] = await db
    .select({ id: portalProjects.id })
    .from(portalProjects)
    .where(
      and(
        eq(portalProjects.id, portalId),
        eq(portalProjects.project, projectId)
      )
    );
  if (!portal) {
    throw new ApiError('BadRequest', 'Portal not found');
  }
}

// Recent workflows and error reasons with their labels, plus labelled ones not
// seen since, so they can still be changed. With `portalId`, the portal's own
// rollups and overrides, each beside the project label it overrides.
export async function listLabels(
  projectId: string,
  opts: { portalId?: string } = {}
) {
  const portal = opts.portalId ?? null;
  if (portal) {
    await assertProjectPortal(projectId, portal);
  }
  const since = sql`current_date - ${LABEL_LOOKBACK_DAYS}::int`;
  const t = projectTraceSummaries;
  const e = projectExceptionLog;
  const reasonsSeen = portal
    ? sql`
        SELECT DISTINCT r.value->>'reason' AS raw
        FROM ${e}, jsonb_array_elements(${e.portalReasons} -> ${portal}::text) r
        WHERE ${e.project} = ${projectId} AND ${e.date} >= ${since}
          AND ${e.portalReasons} ? ${portal}
        ORDER BY 1
        LIMIT ${MAX_LABEL_ROWS}
      `
    : sql`
        SELECT DISTINCT r.value->>'reason' AS raw
        FROM ${e}, jsonb_array_elements(${e.reasons}) r
        WHERE ${e.project} = ${projectId} AND ${e.date} >= ${since}
        ORDER BY 1
        LIMIT ${MAX_LABEL_ROWS}
      `;
  const [workflows, reasons, labels] = await Promise.all([
    db
      .selectDistinct({ raw: t.name })
      .from(t)
      .where(
        and(
          eq(t.project, projectId),
          portal ? eq(t.portal, portal) : isNull(t.portal),
          gte(t.date, since)
        )
      )
      .orderBy(t.name)
      .limit(MAX_LABEL_ROWS),
    db.execute<{ raw: string }>(reasonsSeen),
    db
      .select({
        kind: reportLabels.kind,
        raw: reportLabels.raw,
        label: reportLabels.label,
        portal: reportLabels.portal
      })
      .from(reportLabels)
      .where(
        and(
          eq(reportLabels.project, projectId),
          portal
            ? or(isNull(reportLabels.portal), eq(reportLabels.portal, portal))
            : isNull(reportLabels.portal)
        )
      )
  ]);

  const merge = (kind: LabelKind, seen: string[]) => {
    const of = (forPortal: string | null) =>
      new Map(
        labels
          .filter((l) => l.kind === kind && l.portal === forPortal)
          .map((l) => [l.raw, l.label])
      );
    const own = of(portal);
    const projectDefaults = portal ? of(null) : new Map<string, string>();
    const raws = [...new Set([...seen, ...own.keys()])].sort((a, b) =>
      a.localeCompare(b)
    );
    const seenSet = new Set(seen);
    return raws.map((raw) => ({
      raw,
      label: own.get(raw) ?? null,
      // Portal view only: the fallback project label.
      ...(portal ? { projectLabel: projectDefaults.get(raw) ?? null } : {}),
      seen: seenSet.has(raw)
    }));
  };
  return {
    workflows: merge(
      'workflow',
      workflows.map((w) => w.raw)
    ),
    reasons: merge(
      'reason',
      reasons.rows.map((r) => r.raw).filter((r): r is string => !!r)
    )
  };
}

// Null clears the label. Existing reports keep the labels they were made with.
// Only new labels count against the cap.
export async function setLabel(input: {
  projectId: string;
  portal?: string | null;
  kind: LabelKind;
  raw: string;
  label: string | null;
}) {
  const portal = input.portal ?? null;
  if (portal) {
    await assertProjectPortal(input.projectId, portal);
  }
  const which = and(
    eq(reportLabels.project, input.projectId),
    portal ? eq(reportLabels.portal, portal) : isNull(reportLabels.portal),
    eq(reportLabels.kind, input.kind),
    eq(reportLabels.raw, input.raw)
  );
  if (input.label === null) {
    await db.delete(reportLabels).where(which);
    return;
  }
  const label = input.label;
  await db.transaction(async (tx) => {
    // Serialises concurrent saves for the project, so the cap holds.
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtext(${`report_labels:${input.projectId}`}))`
    );
    const [existing] = await tx
      .select({ id: reportLabels.id })
      .from(reportLabels)
      .where(which);
    const [{ n }] = await tx
      .select({ n: count() })
      .from(reportLabels)
      .where(eq(reportLabels.project, input.projectId));
    if (!existing && n >= MAX_LABELS_PER_PROJECT) {
      throw new ApiError(
        'BadRequest',
        `A project can have at most ${MAX_LABELS_PER_PROJECT.toLocaleString('en')} labels. Clear labels you no longer need.`
      );
    }
    await tx
      .insert(reportLabels)
      .values({
        project: input.projectId,
        portal,
        kind: input.kind,
        raw: input.raw,
        label
      })
      .onConflictDoUpdate({
        target: [
          reportLabels.project,
          reportLabels.portal,
          reportLabels.kind,
          reportLabels.raw
        ],
        set: { label }
      });
  });
}

// Public verify page: whether a SHA-256 matches a file Recount issued. A match
// reveals only the report's ID, period, team and generation date. Deleted and
// expired reports still match. Identical exports can match several reports.
export async function verifyIssuedFile(hash: string) {
  const columns = {
    id: reports.id,
    // Local dates, as the report shows them.
    periodStart: sql<string>`to_char(${reports.periodStart} at time zone ${reports.timezone}, 'YYYY-MM-DD')`,
    periodEnd: sql<string>`to_char((${reports.periodEnd} at time zone ${reports.timezone}) - interval '1 day', 'YYYY-MM-DD')`,
    timezone: reports.timezone,
    teamName: teams.name,
    dateCreated: reports.dateCreated,
    dateExpires: reports.dateExpires,
    dateDeleted: reports.dateDeleted
  };
  const withExpiry = <T extends { dateExpires: Date | null }>(row: T) => ({
    ...row,
    expired: !!row.dateExpires && row.dateExpires <= new Date()
  });
  const [pdf] = await db
    .select(columns)
    .from(reports)
    .innerJoin(projects, eq(projects.id, reports.project))
    .innerJoin(teams, eq(teams.id, projects.team))
    .where(and(eq(reports.pdfHash, hash), eq(reports.status, 'complete')));
  if (pdf) {
    return {
      match: true as const,
      kind: 'pdf' as const,
      report: withExpiry(pdf),
      reports: [withExpiry(pdf)]
    };
  }
  const issued = await db
    .select({ ...columns, kind: reportFiles.kind })
    .from(reportFiles)
    .innerJoin(reports, eq(reports.id, reportFiles.report))
    .innerJoin(projects, eq(projects.id, reports.project))
    .innerJoin(teams, eq(teams.id, projects.team))
    .where(and(eq(reportFiles.sha256, hash), eq(reports.status, 'complete')))
    .orderBy(desc(reports.dateCreated))
    .limit(20);
  if (issued.length === 0) {
    return { match: false as const };
  }
  const matches = issued.map(({ kind: _kind, ...row }) => withExpiry(row));
  return {
    match: true as const,
    kind: issued[0].kind,
    report: matches[0],
    reports: matches
  };
}

function viewTemplateDefinition(
  view: { name: string; view: View },
  period: 'previous_week' | 'previous_month',
  includeTraces: boolean
): TemplateDefinition {
  return {
    scope: [],
    period: { kind: period },
    includeTraces,
    blocks: [
      { id: 'cover', type: 'cover', title: view.name.slice(0, 120) },
      {
        id: 'summary',
        type: 'summary',
        text: '{{runs}} in {{period}}{{runsVsPrevious}}. {{failureSentence}}'
      },
      { id: 'methodology', type: 'methodology' },
      { id: 'integrity', type: 'data_integrity' }
    ],
    records: [
      {
        id: 'records',
        title: view.name.slice(0, 120),
        // Its columns lead the CSV.
        view: view.view
      }
    ]
  };
}

// Applies settings through updateTemplate so records are validated like any
// edit; removed if refused.
async function insertCheckedTemplate(input: {
  projectId: string;
  userId: string;
  name: string;
  definition: TemplateDefinition;
  settings: Omit<
    Parameters<typeof updateTemplate>[0],
    'projectId' | 'templateId' | 'userId' | 'definition'
  >;
}) {
  const entitlements = await projectEntitlements(input.projectId);
  // Checked up front: updateTemplate only validates records that changed.
  if (
    (input.definition.records ?? []).length > 0 &&
    !entitlements.features.auditRecords
  ) {
    throw new ApiError('Forbidden', featureUnavailableMessage('auditRecords'));
  }
  const templateId = await insertTemplate({
    projectId: input.projectId,
    userId: input.userId,
    name: input.name.slice(0, MAX_TEMPLATE_NAME),
    description: null,
    retention: reportRetentionFor(entitlements, '1y'),
    definition: input.definition
  });
  try {
    return await updateTemplate({
      projectId: input.projectId,
      templateId,
      userId: input.userId,
      definition: input.definition,
      ...input.settings
    });
  } catch (err) {
    await db
      .update(reportTemplates)
      .set({ dateDeleted: new Date() })
      .where(eq(reportTemplates.id, templateId));
    throw err;
  }
}

export async function createTemplateFromView(input: {
  projectId: string;
  userId: string;
  view: { name: string; view: View };
}) {
  return insertCheckedTemplate({
    projectId: input.projectId,
    userId: input.userId,
    name: input.view.name,
    definition: viewTemplateDefinition(input.view, 'previous_month', false),
    settings: {}
  });
}

// A portal-scoped weekly or monthly template of the view, sent to the
// portal's members. Monthly ones include traces.
export async function scheduleSharedView(input: {
  projectId: string;
  portalId: string;
  view: { name: string; view: View };
  userId: string;
  cadence: 'weekly' | 'monthly';
}) {
  const monthly = input.cadence === 'monthly';
  return insertCheckedTemplate({
    projectId: input.projectId,
    userId: input.userId,
    name: `${input.view.name} (${input.cadence})`,
    definition: viewTemplateDefinition(
      input.view,
      monthly ? 'previous_month' : 'previous_week',
      monthly
    ),
    settings: {
      portals: [input.portalId],
      scheduled: true,
      recipients: { portalMembers: true, teamMembers: [] }
    }
  });
}
