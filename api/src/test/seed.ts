// Rows for tests that mock services/database (see database.ts). Names and
// addresses are unique, so tests needn't clear up after each other.
import * as schema from 'db';

import db from '@/services/database';

let seq = 0;

export async function seedUser(
  values: Partial<typeof schema.users.$inferInsert> = {}
) {
  seq += 1;
  const [user] = await db
    .insert(schema.users)
    .values({
      firstName: 'Ada',
      lastName: 'Lovelace',
      email: `user-${seq}@example.com`,
      ...values
    })
    .returning();
  return user;
}

export async function seedTeam(
  values: Partial<typeof schema.teams.$inferInsert> = {}
) {
  seq += 1;
  const [team] = await db
    .insert(schema.teams)
    .values({
      slug: `team-${seq}`,
      name: `Team ${seq}`,
      owner: values.owner ?? (await seedUser()).id,
      ...values
    })
    .returning();
  return team;
}

export async function seedProject(
  values: Partial<typeof schema.projects.$inferInsert> = {}
) {
  seq += 1;
  const [project] = await db
    .insert(schema.projects)
    .values({
      slug: `project-${seq}`,
      name: `Project ${seq}`,
      team: values.team ?? (await seedTeam()).id,
      timezone: 'UTC',
      ...values
    })
    .returning();
  return project;
}

export async function seedPortal(
  values: Partial<typeof schema.portals.$inferInsert> = {}
) {
  seq += 1;
  const [portal] = await db
    .insert(schema.portals)
    .values({
      slug: `portal-${seq}`,
      name: `Portal ${seq}`,
      team: values.team ?? (await seedTeam()).id,
      ...values
    })
    .returning();
  return portal;
}
