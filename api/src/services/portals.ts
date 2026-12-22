import { isDeepStrictEqual } from 'node:util';
import {
  and,
  asc,
  count,
  eq,
  gt,
  inArray,
  like,
  or,
  sql,
  type InferSelectModel,
  type SQL
} from 'drizzle-orm';
import {
  getTeamEntitlements,
  markPortalChange,
  portalApiKeys,
  portalInvitations,
  portalMembers,
  portalProjects,
  portals,
  projects,
  reports,
  teams
} from 'db';

import ApiError from '@/ApiError';
import logger from '@/services/logger';
import type { PortalBrandingShape } from '@/utils/branding';
import { toSlug } from '@/utils/slugs';
import { deleteBrandingAsset } from './s3';
import { brandingLogoHashes } from './portalAssets';
import { deleteReportFiles, reportPrefix } from './reportFiles';
import db, { isForeignKeyViolation, isUniqueViolation } from './database';
import { limitReachedMessage } from '@/plugins';

type Portal = InferSelectModel<typeof portals>;
type PortalProjectRow = InferSelectModel<typeof portalProjects>;

export type PortalProject = PortalProjectRow & {
  projectName: string;
  projectSlug: string;
  projectTimezone: string;
};

export type PortalWithProjects = Portal & { projects: PortalProject[] };

export type ListedPortal = PortalWithProjects & {
  memberCount: number;
  invitationCount: number;
};

type Project = InferSelectModel<typeof projects>;

function toPortalProject(
  link: PortalProjectRow,
  project: Project
): PortalProject {
  return {
    ...link,
    projectName: project.name,
    projectSlug: project.slug,
    projectTimezone: project.timezone
  };
}

// Projects in the order they were added, which is the order members see.
async function getProjectsOfPortals(
  portalIds: string[]
): Promise<Map<string, { link: PortalProject; project: Project }[]>> {
  const byPortal = new Map<string, { link: PortalProject; project: Project }[]>(
    portalIds.map((id) => [id, []])
  );
  if (portalIds.length === 0) {
    return byPortal;
  }
  const rows = await db
    .select({ link: portalProjects, project: projects })
    .from(portalProjects)
    .innerJoin(projects, eq(portalProjects.project, projects.id))
    .where(inArray(portalProjects.portal, portalIds))
    .orderBy(asc(portalProjects.dateCreated), asc(portalProjects.id));
  for (const row of rows) {
    byPortal.get(row.link.portal)?.push({
      link: toPortalProject(row.link, row.project),
      project: row.project
    });
  }
  return byPortal;
}

async function getLinksOfPortals(
  portalIds: string[]
): Promise<Map<string, PortalProject[]>> {
  const byPortal = await getProjectsOfPortals(portalIds);
  return new Map(
    [...byPortal].map(([id, rows]) => [id, rows.map((r) => r.link)])
  );
}

type Queries = Pick<typeof db, 'select'>;

export async function countPortalsForTeam(
  teamId: string,
  q: Queries = db
): Promise<number> {
  const [row] = await q
    .select({ total: count() })
    .from(portals)
    .where(eq(portals.team, teamId));
  return row?.total ?? 0;
}

// Serialises portal creates with anything else that counts portals against a
// limit (e.g. a plugin changing entitlements). fn runs on the locked transaction.
export async function withPortalLock<T>(
  teamId: string,
  fn: (tx: Parameters<Parameters<typeof db.transaction>[0]>[0]) => Promise<T>
): Promise<T> {
  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${teamId}))`);
    return fn(tx);
  });
}

// Shows nothing until a project is added (addPortalProject).
export async function createPortal({
  teamId,
  name,
  description,
  branding
}: {
  teamId: string;
  name: string;
  description?: string | null;
  branding?: PortalBrandingShape | null;
}): Promise<PortalWithProjects> {
  const slug = toSlug(name);
  if (!slug) {
    throw new ApiError('BadRequest', "That name can't be used for a portal");
  }
  const portal = await withPortalLock(teamId, async (tx) => {
    const { maxPortals } = await getTeamEntitlements(tx, teamId);
    if (
      maxPortals !== null &&
      (await countPortalsForTeam(teamId, tx)) >= maxPortals
    ) {
      throw new ApiError(
        'Forbidden',
        limitReachedMessage('portals', maxPortals)
      );
    }
    const [created] = await tx
      .insert(portals)
      .values({
        team: teamId,
        name,
        slug,
        description: description ?? null,
        branding: branding ?? null
      })
      .returning();
    return created;
  });
  return { ...portal, projects: [] };
}

// Marks the link's rollups stale for retained days; summarise rebuilds them.
// Call after the change commits. Best effort.
async function rebuildPortalRollups(portalProjectId: string): Promise<void> {
  try {
    await db.execute(markPortalChange(portalProjectId));
  } catch (err) {
    logger.error("Failed to mark portal's report rollups for a rebuild", {
      portalProjectId,
      err
    });
  }
}

export async function getPortals(teamId: string): Promise<ListedPortal[]> {
  const rows = await db.query.portals.findMany({
    where: eq(portals.team, teamId),
    orderBy: portals.dateCreated
  });
  const ids = rows.map((p) => p.id);
  const [projectsByPortal, members, invitations] = await Promise.all([
    getLinksOfPortals(ids),
    countByPortal(portalMembers, ids),
    countByPortal(
      portalInvitations,
      ids,
      gt(portalInvitations.dateExpires, sql`now()`)
    )
  ]);
  return rows.map((portal) => ({
    ...portal,
    projects: projectsByPortal.get(portal.id) ?? [],
    memberCount: members.get(portal.id) ?? 0,
    invitationCount: invitations.get(portal.id) ?? 0
  }));
}

async function countByPortal(
  table: typeof portalMembers | typeof portalInvitations,
  portalIds: string[],
  condition?: SQL
): Promise<Map<string, number>> {
  if (portalIds.length === 0) {
    return new Map();
  }
  const rows = await db
    .select({ portal: table.portal, total: count() })
    .from(table)
    .where(and(inArray(table.portal, portalIds), condition))
    .groupBy(table.portal);
  return new Map(rows.map((r) => [r.portal, r.total]));
}

export async function getPortal(
  id: string,
  teamId: string
): Promise<Portal | null> {
  const portal = await db.query.portals.findFirst({
    where: and(eq(portals.id, id), eq(portals.team, teamId))
  });
  return portal ?? null;
}

export async function getProjectPortal(
  id: string,
  projectId: string
): Promise<PortalProjectRow | null> {
  const [row] = await db
    .select()
    .from(portalProjects)
    .where(
      and(eq(portalProjects.id, id), eq(portalProjects.project, projectId))
    )
    .limit(1);
  return row ?? null;
}

export type PortalWithScope = {
  portal: Portal;
  team: InferSelectModel<typeof teams>;
  projects: PortalProject[];
  projectRows: Map<string, Project>;
};

// No user involved: callers decide who may see it.
export async function getTeamPortalRowBySlug(
  teamSlug: string,
  portalSlug: string
): Promise<{ portal: Portal; team: InferSelectModel<typeof teams> } | null> {
  const [row] = await db
    .select({ portal: portals, team: teams })
    .from(portals)
    .innerJoin(teams, eq(portals.team, teams.id))
    .where(and(eq(teams.slug, teamSlug), eq(portals.slug, portalSlug)))
    .limit(1);
  return row ?? null;
}

export async function getTeamPortalBySlug(
  teamSlug: string,
  portalSlug: string
): Promise<PortalWithScope | null> {
  const row = await getTeamPortalRowBySlug(teamSlug, portalSlug);
  return row && withScope(row);
}

async function withScope(row: {
  portal: Portal;
  team: InferSelectModel<typeof teams>;
}): Promise<PortalWithScope> {
  const rows = (await getProjectsOfPortals([row.portal.id])).get(
    row.portal.id
  )!;
  return {
    ...row,
    projects: rows.map((r) => r.link),
    projectRows: new Map(rows.map((r) => [r.project.id, r.project]))
  };
}

// What a Portal API key reaches.
export async function getPortalWithScope(
  portalId: string
): Promise<PortalWithScope | null> {
  const [row] = await db
    .select({ portal: portals, team: teams })
    .from(portals)
    .innerJoin(teams, eq(portals.team, teams.id))
    .where(eq(portals.id, portalId))
    .limit(1);
  return row ? withScope(row) : null;
}

// Logos are content-addressed per team, so portals can share an S3 object.
// Must run after the DB write that could orphan a hash.
async function deleteOrphanedLogos(
  candidateHashes: string[],
  teamId: string,
  teamSlug: string
): Promise<void> {
  if (candidateHashes.length === 0) {
    return;
  }

  const remaining = await db
    .select({ branding: portals.branding })
    .from(portals)
    .where(eq(portals.team, teamId));
  const stillReferenced = new Set(
    remaining.flatMap((p) => brandingLogoHashes(p.branding))
  );

  await Promise.all(
    candidateHashes
      .filter((hash) => !stillReferenced.has(hash))
      .map((hash) =>
        deleteBrandingAsset({ teamSlug, hash }).catch((err) => {
          // The DB write succeeded; don't fail the request over a dangling object.
          logger.error('Failed to delete branding asset', { hash, err });
        })
      )
  );
}

export async function updatePortal(
  id: string,
  team: { id: string; slug: string },
  patch: {
    name?: string;
    description?: string | null;
    branding?: PortalBrandingShape | null;
  }
): Promise<PortalWithProjects | null> {
  const previous = 'branding' in patch ? await getPortal(id, team.id) : null;

  const [portal] = await db
    .update(portals)
    .set({ ...patch, dateUpdated: new Date() })
    .where(and(eq(portals.id, id), eq(portals.team, team.id)))
    .returning();
  if (!portal) {
    return null;
  }

  if (previous && 'branding' in patch) {
    const newHashes = new Set(brandingLogoHashes(portal.branding));
    const orphanedHashes = brandingLogoHashes(previous.branding).filter(
      (hash) => !newHashes.has(hash)
    );
    await deleteOrphanedLogos(orphanedHashes, team.id, team.slug);
  }

  const projectsByPortal = await getLinksOfPortals([portal.id]);
  return { ...portal, projects: projectsByPortal.get(portal.id) ?? [] };
}

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

// Read with the links locked, so a report being generated waits for the
// delete and fails, rather than leaving its files behind.
async function lockLinkReportPrefixes(tx: Tx, where: SQL): Promise<string[]> {
  const links = await tx
    .select({ id: portalProjects.id, project: portalProjects.project })
    .from(portalProjects)
    .where(where)
    .for('update');
  if (links.length === 0) {
    return [];
  }
  const projectOf = new Map(links.map((l) => [l.id, l.project]));
  const rows = await tx
    .select({ id: reports.id, portal: reports.portal })
    .from(reports)
    .where(
      inArray(
        reports.portal,
        links.map((l) => l.id)
      )
    );
  return rows.map((r) => reportPrefix(projectOf.get(r.portal!)!, r.id));
}

export async function deletePortal(
  id: string,
  team: { id: string; slug: string }
): Promise<void> {
  const portal = await getPortal(id, team.id);
  if (!portal) {
    return;
  }

  const prefixes = await db.transaction(async (tx) => {
    // Locked first, so a concurrent invitation accept fails cleanly instead of
    // being cascaded away.
    const [locked] = await tx
      .select({ id: portals.id })
      .from(portals)
      .where(and(eq(portals.id, id), eq(portals.team, team.id)))
      .for('update');
    if (!locked) {
      return [];
    }
    // Members and invitees must be removed first, so no one loses access
    // silently. Lapsed invitations go with it.
    const [member] = await tx
      .select({ id: portalMembers.id })
      .from(portalMembers)
      .where(eq(portalMembers.portal, id))
      .limit(1);
    const [invitation] = await tx
      .select({ id: portalInvitations.id })
      .from(portalInvitations)
      .where(
        and(
          eq(portalInvitations.portal, id),
          gt(portalInvitations.dateExpires, sql`now()`)
        )
      )
      .limit(1);
    if (member || invitation) {
      throw new ApiError(
        'Conflict',
        "Remove this portal's users and revoke its pending invitations before deleting it"
      );
    }
    // Likewise Portal API keys, which would stop working without warning.
    const [apiKey] = await tx
      .select({ id: portalApiKeys.id })
      .from(portalApiKeys)
      .where(eq(portalApiKeys.portal, id))
      .limit(1);
    if (apiKey) {
      throw new ApiError(
        'Conflict',
        "Revoke this portal's API keys before deleting it"
      );
    }
    // Reports cascade; their files are deleted after.
    const prefixes = await lockLinkReportPrefixes(
      tx,
      eq(portalProjects.portal, id)
    );
    await tx.delete(portals).where(eq(portals.id, id));
    return prefixes;
  });

  await deleteOrphanedLogos(
    brandingLogoHashes(portal.branding),
    team.id,
    team.slug
  );
  await deleteReportFiles(prefixes);
}

// Unique within the portal (-2, -3... on collision).
async function uniquePortalProjectSlug(
  portalId: string,
  label: string,
  fallback: string
): Promise<string> {
  const base = toSlug(label) || fallback || 'project';
  const taken = new Set(
    (
      await db
        .select({ slug: portalProjects.slug })
        .from(portalProjects)
        .where(
          and(
            eq(portalProjects.portal, portalId),
            or(
              eq(portalProjects.slug, base),
              like(portalProjects.slug, `${base}-%`)
            )
          )
        )
    ).map((r) => r.slug)
  );
  if (!taken.has(base)) {
    return base;
  }
  let n = 2;
  while (taken.has(`${base}-${n}`)) {
    n += 1;
  }
  return `${base}-${n}`;
}

async function getTeamProject(
  projectId: string,
  teamId: string
): Promise<InferSelectModel<typeof projects> | null> {
  const project = await db.query.projects.findFirst({
    where: and(eq(projects.id, projectId), eq(projects.team, teamId))
  });
  return project ?? null;
}

async function getPortalProject(
  id: string,
  portalId: string,
  teamId: string
): Promise<PortalProject | null> {
  const [row] = await db
    .select({ link: portalProjects, project: projects })
    .from(portalProjects)
    .innerJoin(projects, eq(portalProjects.project, projects.id))
    .where(
      and(
        eq(portalProjects.id, id),
        eq(portalProjects.portal, portalId),
        eq(portalProjects.team, teamId)
      )
    )
    .limit(1);
  return row ? toPortalProject(row.link, row.project) : null;
}

// The label is what portal members see; defaults to the project's name.
export async function addPortalProject(
  portalId: string,
  teamId: string,
  input: {
    projectId: string;
    label?: string | null;
    description?: string | null;
    metadataFilter?: Record<string, unknown> | null;
    sharedWorkflows?: string[];
  }
): Promise<PortalProject> {
  const portal = await getPortal(portalId, teamId);
  if (!portal) {
    throw new ApiError('NotFound', 'Portal not found');
  }
  const project = await getTeamProject(input.projectId, teamId);
  if (!project) {
    throw new ApiError('NotFound', 'Project not found');
  }
  const label = input.label?.trim() || project.name;

  // Retried if a concurrent add takes the slug first.
  let link: PortalProjectRow | undefined;
  for (let attempt = 0; !link; attempt += 1) {
    const slug = await uniquePortalProjectSlug(portalId, label, project.slug);
    try {
      [link] = await db
        .insert(portalProjects)
        .values({
          portal: portalId,
          project: project.id,
          team: teamId,
          label,
          slug,
          description: input.description ?? null,
          metadataFilter: input.metadataFilter ?? null,
          sharedWorkflows: input.sharedWorkflows ?? []
        })
        .returning();
    } catch (err) {
      // Portal deleted concurrently.
      if (isForeignKeyViolation(err)) {
        throw new ApiError('NotFound', 'Portal not found');
      }
      if (!isUniqueViolation(err)) {
        throw err;
      }
      const [existing] = await db
        .select({ id: portalProjects.id })
        .from(portalProjects)
        .where(
          and(
            eq(portalProjects.portal, portalId),
            eq(portalProjects.project, project.id)
          )
        );
      if (existing) {
        throw new ApiError(
          'Conflict',
          'That project is already in this portal'
        );
      }
      if (attempt >= 2) {
        throw err;
      }
    }
  }

  await rebuildPortalRollups(link.id);
  return toPortalProject(link, project);
}

export async function updatePortalProject(
  id: string,
  portalId: string,
  teamId: string,
  patch: {
    label?: string;
    description?: string | null;
    metadataFilter?: Record<string, unknown> | null;
    sharedWorkflows?: string[];
  }
): Promise<PortalProject | null> {
  const previous = await getPortalProject(id, portalId, teamId);
  if (!previous) {
    return null;
  }

  const [link] = await db
    .update(portalProjects)
    .set({ ...patch, dateUpdated: new Date() })
    .where(eq(portalProjects.id, id))
    .returning();
  if (!link) {
    return null;
  }

  // Visible traces changed, so rebuild rollups. Records apply visibility at
  // read time.
  if (
    ('metadataFilter' in patch &&
      !isDeepStrictEqual(previous.metadataFilter, link.metadataFilter)) ||
    ('sharedWorkflows' in patch &&
      !isDeepStrictEqual(
        [...previous.sharedWorkflows].sort(),
        [...link.sharedWorkflows].sort()
      ))
  ) {
    await rebuildPortalRollups(link.id);
  }

  return {
    ...link,
    projectName: previous.projectName,
    projectSlug: previous.projectSlug,
    projectTimezone: previous.projectTimezone
  };
}

// Also removes its rollups, reports, templates, labels and saved views there.
export async function removePortalProject(
  id: string,
  portalId: string,
  teamId: string
): Promise<void> {
  const prefixes = await db.transaction(async (tx) => {
    const where = and(
      eq(portalProjects.id, id),
      eq(portalProjects.portal, portalId),
      eq(portalProjects.team, teamId)
    )!;
    const found = await lockLinkReportPrefixes(tx, where);
    await tx.delete(portalProjects).where(where);
    return found;
  });
  await deleteReportFiles(prefixes);
}
