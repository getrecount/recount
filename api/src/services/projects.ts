import {
  and,
  count,
  eq,
  gt,
  gte,
  isNotNull,
  or,
  sql,
  type InferSelectModel
} from 'drizzle-orm';

import db from './database';
import {
  archivePrefix,
  projects,
  queueFileDeletions,
  reportPrefix,
  teamMembers,
  teams,
  traces
} from 'db';
import ApiError from '@/ApiError';
import { toSlug } from '@/utils/slugs';
import { deleteFiles } from './storedFiles';

export async function createProject(
  name: string,
  teamId: string,
  timezone?: string
): Promise<InferSelectModel<typeof projects>> {
  const slug = toSlug(name);
  if (!slug) {
    throw new ApiError('BadRequest', 'Please choose a different project name');
  }
  const [project] = await db
    .insert(projects)
    .values({
      name,
      slug,
      team: teamId,
      ...(timezone !== undefined && { timezone })
    })
    .returning();
  return project;
}

export async function countProjectsForTeam(teamId: string): Promise<number> {
  const [row] = await db
    .select({ total: count() })
    .from(projects)
    .where(eq(projects.team, teamId));
  return row?.total ?? 0;
}

export async function getProjectsForTeam(
  teamId: string
): Promise<InferSelectModel<typeof projects>[]> {
  return db.select().from(projects).where(eq(projects.team, teamId));
}

export async function getProjectForUser(
  teamSlug: string,
  projectSlug: string,
  userId: string
): Promise<{
  team: InferSelectModel<typeof teams>;
  project: InferSelectModel<typeof projects>;
  role: 'owner' | InferSelectModel<typeof teamMembers>['role'];
} | null> {
  const [row] = await db
    .select({ team: teams, project: projects, memberRole: teamMembers.role })
    .from(projects)
    .innerJoin(teams, eq(projects.team, teams.id))
    .leftJoin(
      teamMembers,
      and(eq(teamMembers.team, teams.id), eq(teamMembers.user, userId))
    )
    .where(
      and(
        eq(teams.slug, teamSlug),
        eq(projects.slug, projectSlug),
        or(eq(teams.owner, userId), isNotNull(teamMembers.id))
      )
    )
    .limit(1);

  if (!row) {
    return null;
  }

  const role =
    row.team.owner === userId ? 'owner' : (row.memberRole ?? 'member');

  return {
    team: row.team,
    project: row.project,
    role
  };
}

export async function updateProject(
  projectId: string,
  name: string,
  timezone?: string
): Promise<InferSelectModel<typeof projects>> {
  const [project] = await db
    .update(projects)
    .set({ name, ...(timezone !== undefined && { timezone }) })
    .where(eq(projects.id, projectId))
    .returning();
  return project;
}

// Portal links go with it; portals belong to the team and stay.
export async function deleteProject(projectId: string): Promise<void> {
  const files = [reportPrefix(projectId), archivePrefix(projectId)];
  await db.transaction(async (tx) => {
    await tx.delete(projects).where(eq(projects.id, projectId));
    await queueFileDeletions(tx, files);
  });
  await deleteFiles(files);
}

export async function getProjectByIdForUser(
  projectId: string,
  userId: string
): Promise<InferSelectModel<typeof projects> | null> {
  const [row] = await db
    .select({ project: projects })
    .from(projects)
    .innerJoin(teams, eq(projects.team, teams.id))
    .leftJoin(
      teamMembers,
      and(eq(teamMembers.team, teams.id), eq(teamMembers.user, userId))
    )
    .where(
      and(
        eq(projects.id, projectId),
        or(eq(teams.owner, userId), isNotNull(teamMembers.id))
      )
    )
    .limit(1);

  return row?.project ?? null;
}

export const ACTIVITY_DAYS = 30;

export type ProjectActivity = {
  projectId: string;
  lastTraceAt: Date | null;
  // Oldest first, zero-filled, ending today in the project's timezone.
  days: { date: string; count: number }[];
};

export function fillActivityDays(
  today: string,
  counts: Map<string, number>
): ProjectActivity['days'] {
  const end = new Date(`${today}T00:00:00Z`);
  return Array.from({ length: ACTIVITY_DAYS }, (_, i) => {
    const d = new Date(end);
    d.setUTCDate(end.getUTCDate() - (ACTIVITY_DAYS - 1 - i));
    const date = d.toISOString().slice(0, 10);
    return { date, count: counts.get(date) ?? 0 };
  });
}

// One query for the whole team: getTraceDailyStats reads span counts and
// durations the cards don't need. Sandbox traces don't count.
export async function getProjectActivityForTeam(
  teamId: string
): Promise<ProjectActivity[]> {
  const localNow = sql`(now() at time zone ${projects.timezone})`;
  const today = sql<string>`to_char(${localNow}, 'YYYY-MM-DD')`;
  const day = sql<string>`to_char(${traces.dateCreated} at time zone ${projects.timezone}, 'YYYY-MM-DD')`;
  // The int cast matters: an untyped parameter here is taken as a date.
  const windowStart = sql`((${localNow}::date - ${ACTIVITY_DAYS - 1}::int)::timestamp at time zone ${projects.timezone})`;

  const [teamProjects, counts] = await Promise.all([
    db
      .select({
        id: projects.id,
        today,
        // Correlated so each project gets a backward scan of
        // traces_project_date_idx; a grouped max() would read every trace in the
        // team. Columns are spelled out because ${projects.id} would render
        // unqualified and resolve to traces.id.
        lastTraceAt: sql<Date | null>`(
          select max(t.date_created) from ${traces} t
          where t.project = ${projects}.id and t.date_expires > now()
        )`.mapWith(traces.dateCreated)
      })
      .from(projects)
      .where(eq(projects.team, teamId)),
    db
      .select({ project: traces.project, date: day, count: count() })
      .from(traces)
      .innerJoin(projects, eq(traces.project, projects.id))
      .where(
        and(
          eq(projects.team, teamId),
          gt(traces.dateExpires, sql`now()`),
          gte(traces.dateCreated, windowStart)
        )
      )
      .groupBy(traces.project, day)
  ]);

  const countsByProject = new Map<string, Map<string, number>>();
  for (const c of counts) {
    let days = countsByProject.get(c.project);
    if (!days) {
      days = new Map();
      countsByProject.set(c.project, days);
    }
    days.set(c.date, c.count);
  }

  return teamProjects.map((p) => ({
    projectId: p.id,
    lastTraceAt: p.lastTraceAt,
    days: fillActivityDays(p.today, countsByProject.get(p.id) ?? new Map())
  }));
}
