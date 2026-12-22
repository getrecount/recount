import {
  and,
  count,
  eq,
  gt,
  isNotNull,
  or,
  type InferSelectModel
} from 'drizzle-orm';

import db from './database';
import {
  archivePrefix,
  invitations,
  projects,
  queueFileDeletions,
  reportPrefix,
  teamMembers,
  teams,
  users
} from 'db';
import ApiError from '@/ApiError';
import { toSlug, isReservedTeamSlug } from '@/utils/slugs';
import { teamLogoKeys } from './portalAssets';
import { deleteFiles } from './storedFiles';
import { beforeTeamDeleted, onTeamCreated } from '@/plugins';

// Runs plugins' onTeamCreated in the same transaction.
export async function createTeam(
  name: string,
  ownerId: string
): Promise<InferSelectModel<typeof teams>> {
  const slug = toSlug(name);
  if (!slug || isReservedTeamSlug(slug)) {
    throw new ApiError('BadRequest', 'Please choose a different team name');
  }

  return await db.transaction(async (tx) => {
    const [team] = await tx
      .insert(teams)
      .values({ name, slug, owner: ownerId })
      .returning();
    await onTeamCreated(tx, team);
    return team;
  });
}

export async function getTeamsForUser(
  userId: string
): Promise<InferSelectModel<typeof teams>[]> {
  const rows = await db
    .select({ team: teams })
    .from(teams)
    .leftJoin(
      teamMembers,
      and(eq(teamMembers.team, teams.id), eq(teamMembers.user, userId))
    )
    .where(or(eq(teams.owner, userId), isNotNull(teamMembers.id)));

  return rows.map((r) => r.team);
}

export async function getTeamForUser(
  slug: string,
  userId: string
): Promise<{
  team: InferSelectModel<typeof teams>;
  role: 'owner' | InferSelectModel<typeof teamMembers>['role'];
} | null> {
  const [row] = await db
    .select({ team: teams, memberRole: teamMembers.role })
    .from(teams)
    .leftJoin(
      teamMembers,
      and(eq(teamMembers.team, teams.id), eq(teamMembers.user, userId))
    )
    .where(
      and(
        eq(teams.slug, slug),
        or(eq(teams.owner, userId), isNotNull(teamMembers.id))
      )
    )
    .limit(1);

  if (!row) {
    return null;
  }

  const role =
    row.team.owner === userId ? 'owner' : (row.memberRole ?? 'member');

  return { team: row.team, role };
}

export async function updateTeam(
  teamId: string,
  name: string
): Promise<InferSelectModel<typeof teams>> {
  const [updated] = await db
    .update(teams)
    .set({ name })
    .where(eq(teams.id, teamId))
    .returning();
  return updated;
}

export async function deleteTeam(
  team: InferSelectModel<typeof teams>
): Promise<void> {
  await beforeTeamDeleted(team);

  const files = await db.transaction(async (tx) => {
    // Locked, so no project or portal is added once their files are listed.
    await tx
      .select({ id: teams.id })
      .from(teams)
      .where(eq(teams.id, team.id))
      .for('update');
    const owned = await tx
      .select({ id: projects.id })
      .from(projects)
      .where(eq(projects.team, team.id));
    const files = [
      ...(await teamLogoKeys(tx, team)),
      ...owned.flatMap((p) => [reportPrefix(p.id), archivePrefix(p.id)])
    ];
    await tx.delete(teams).where(eq(teams.id, team.id));
    await queueFileDeletions(tx, files);
    return files;
  });
  await deleteFiles(files);
}

export async function countMembersForTeam(teamId: string): Promise<number> {
  const [activeRow] = await db
    .select({ total: count() })
    .from(teamMembers)
    .where(eq(teamMembers.team, teamId));

  const [pendingRow] = await db
    .select({ total: count() })
    .from(invitations)
    .where(
      and(eq(invitations.team, teamId), gt(invitations.dateExpires, new Date()))
    );

  // +1 for the owner
  return 1 + (activeRow?.total ?? 0) + (pendingRow?.total ?? 0);
}

export async function getOwnerEmail(ownerId: string): Promise<string> {
  const [owner] = await db
    .select({ email: users.email })
    .from(users)
    .where(eq(users.id, ownerId))
    .limit(1);
  return owner!.email;
}

export async function getMemberForTeam(
  teamId: string,
  userId: string
): Promise<InferSelectModel<typeof teamMembers> | undefined> {
  const [member] = await db
    .select()
    .from(teamMembers)
    .where(and(eq(teamMembers.team, teamId), eq(teamMembers.user, userId)))
    .limit(1);
  return member;
}

export async function removeMember(
  teamId: string,
  userId: string
): Promise<void> {
  await db
    .delete(teamMembers)
    .where(and(eq(teamMembers.team, teamId), eq(teamMembers.user, userId)));
}

export async function updateMemberRole(
  teamId: string,
  userId: string,
  role: InferSelectModel<typeof teamMembers>['role']
): Promise<void> {
  await db
    .update(teamMembers)
    .set({ role })
    .where(and(eq(teamMembers.team, teamId), eq(teamMembers.user, userId)));
}

export async function transferOwnership(
  teamId: string,
  newOwnerId: string,
  currentOwnerId: string
): Promise<void> {
  await db.transaction(async (tx) => {
    await tx
      .update(teams)
      .set({ owner: newOwnerId })
      .where(eq(teams.id, teamId));
    await tx
      .delete(teamMembers)
      .where(
        and(eq(teamMembers.team, teamId), eq(teamMembers.user, newOwnerId))
      );
    await tx
      .delete(teamMembers)
      .where(
        and(eq(teamMembers.team, teamId), eq(teamMembers.user, currentOwnerId))
      );
    await tx.insert(teamMembers).values({
      team: teamId,
      user: currentOwnerId,
      role: 'admin'
    });
  });
}

export async function getTeamMembers(teamId: string, ownerId: string) {
  const owner = await db
    .select({
      id: users.id,
      firstName: users.firstName,
      lastName: users.lastName,
      email: users.email,
      dateCreated: users.dateCreated
    })
    .from(users)
    .where(eq(users.id, ownerId))
    .limit(1);

  const members = await db
    .select({
      id: users.id,
      firstName: users.firstName,
      lastName: users.lastName,
      email: users.email,
      role: teamMembers.role,
      dateCreated: teamMembers.dateCreated
    })
    .from(teamMembers)
    .innerJoin(users, eq(teamMembers.user, users.id))
    .where(eq(teamMembers.team, teamId));

  const pending = await db
    .select({
      id: invitations.id,
      email: invitations.email,
      role: invitations.role,
      dateCreated: invitations.dateCreated,
      dateExpires: invitations.dateExpires
    })
    .from(invitations)
    .where(
      and(eq(invitations.team, teamId), gt(invitations.dateExpires, new Date()))
    );

  const ownerRow = owner[0];
  return [
    ...(ownerRow
      ? [{ ...ownerRow, role: 'owner' as const, status: 'active' as const }]
      : []),
    ...members.map((m) => ({ ...m, status: 'active' as const })),
    ...pending.map((p) => ({
      ...p,
      firstName: null,
      lastName: null,
      status: 'pending' as const
    }))
  ];
}
