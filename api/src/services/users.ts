import { eq, sql, type InferSelectModel } from 'drizzle-orm';

import db from './database';
import ApiError from '@/ApiError';
import { accountDeletionBlockers, resolveAccountDeletion } from '@/plugins';
import { projects, teamMembers, teams, users } from 'db';

export async function updateUser(
  userId: string,
  firstName: string,
  lastName: string
): Promise<InferSelectModel<typeof users>> {
  const [updated] = await db
    .update(users)
    .set({ firstName, lastName, dateUpdated: new Date() })
    .where(eq(users.id, userId))
    .returning();

  if (!updated) {
    throw new ApiError('NotFound', 'User not found');
  }

  return updated;
}

export type OwnedTeamEligibility = {
  teamId: string;
  teamName: string;
  projectCount: number;
  memberCount: number;
  // From plugins (accountDeletionBlockers). Ones with a resolution are cleared on
  // deletion if the person agrees; others must be dealt with first.
  blockers: { message: string; resolution: string | null }[];
};

export async function getDeleteEligibility(
  userId: string
): Promise<OwnedTeamEligibility[]> {
  const rows = await db
    .select({
      id: teams.id,
      slug: teams.slug,
      name: teams.name,
      owner: teams.owner,
      projectCount: sql<number>`count(distinct ${projects.id})::int`.mapWith(
        Number
      ),
      memberCount: sql<number>`count(distinct ${teamMembers.id})::int`.mapWith(
        Number
      )
    })
    .from(teams)
    .leftJoin(projects, eq(projects.team, teams.id))
    .leftJoin(teamMembers, eq(teamMembers.team, teams.id))
    .where(eq(teams.owner, userId))
    .groupBy(teams.id);

  const blockers = await accountDeletionBlockers(userId, rows);
  return rows.map((row) => ({
    teamId: row.id,
    teamName: row.name,
    projectCount: row.projectCount,
    memberCount: row.memberCount,
    blockers: blockers
      .filter((b) => b.team === row.id)
      .map(({ message, resolution }) => ({
        message,
        resolution: resolution ?? null
      }))
  }));
}

// Also deletes owned teams. Refused while one has projects or a plugin blocker;
// `resolveBlockers` lets plugins clear the ones they can.
export async function deleteUser(
  userId: string,
  resolveBlockers: boolean
): Promise<void> {
  let ownedTeams = await getDeleteEligibility(userId);

  if (resolveBlockers) {
    await resolveAccountDeletion(
      userId,
      ownedTeams
        .filter((t) => t.blockers.some((b) => b.resolution))
        .map((t) => t.teamId)
    );
    ownedTeams = await getDeleteEligibility(userId);
  }

  for (const team of ownedTeams) {
    const [blocker] = team.blockers;
    if (blocker) {
      throw new ApiError('Conflict', blocker.message);
    }
    if (team.projectCount > 0) {
      throw new ApiError(
        'Conflict',
        `Team "${team.teamName}" has ${team.projectCount} project(s). Delete all projects before deleting your account.`
      );
    }
  }

  await db.delete(users).where(eq(users.id, userId));
}
