// Team members chosen to be emailed.

import { and, eq, inArray } from 'drizzle-orm';
import { teamMembers, teams, users } from 'db';

import type db from './database';

type Select = Pick<typeof db, 'select'>;

// Non-members are dropped rather than refused, so settings saved with someone
// who has since left still save. Checked again when emails are queued.
export async function onTheTeam(
  tx: Select,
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

// By user id, leaving out anyone no longer on the team. The owner has no
// team_members row.
export async function teamEmails(
  tx: Select,
  team: string,
  userIds: string[]
): Promise<Map<string, string>> {
  if (userIds.length === 0) {
    return new Map();
  }
  const fields = { id: users.id, email: users.email };
  const owner = await tx
    .select(fields)
    .from(teams)
    .innerJoin(users, eq(users.id, teams.owner))
    .where(and(eq(teams.id, team), inArray(users.id, userIds)));
  const members = await tx
    .select(fields)
    .from(teamMembers)
    .innerJoin(users, eq(users.id, teamMembers.user))
    .where(and(eq(teamMembers.team, team), inArray(users.id, userIds)));
  return new Map([...owner, ...members].map((u) => [u.id, u.email]));
}
