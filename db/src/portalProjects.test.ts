// A portal's team must be its project's.

import assert from 'node:assert/strict';
import path from 'node:path';
import { afterAll, beforeAll, describe, it } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';

import { portalProjects, portals, projects, teams, users } from './schema';

let client: PGlite;
let db: ReturnType<typeof drizzle>;
let owner: string;
let project: string;
let projectTeam: string;

beforeAll(async () => {
  client = new PGlite();
  db = drizzle(client);
  await migrate(db, {
    migrationsFolder: path.join(import.meta.dirname, '../drizzle')
  });
  [{ id: owner }] = await db
    .insert(users)
    .values({
      firstName: 'Ada',
      lastName: 'Lovelace',
      email: 'ada@example.com'
    })
    .returning({ id: users.id });
  projectTeam = await addTeam();
  [{ id: project }] = await db
    .insert(projects)
    .values({ slug: 'project', name: 'Project', team: projectTeam })
    .returning({ id: projects.id });
});

afterAll(async () => {
  await client.close();
});

let seq = 0;
async function addTeam(): Promise<string> {
  seq += 1;
  const [team] = await db
    .insert(teams)
    .values({ slug: `team-${seq}`, name: `Team ${seq}`, owner })
    .returning({ id: teams.id });
  return team.id;
}

// Drizzle wraps the driver's error; the constraint's in its cause.
async function rejectsWith(promise: Promise<unknown>, constraint: string) {
  await assert.rejects(promise, (err: { cause?: { message?: string } }) =>
    String(err.cause?.message).includes(constraint)
  );
}

describe("a portal's projects", () => {
  async function addPortal(team: string): Promise<string> {
    seq += 1;
    const [portal] = await db
      .insert(portals)
      .values({ team, name: `Portal ${seq}`, slug: `portal-${seq}` })
      .returning({ id: portals.id });
    return portal.id;
  }

  it("have to be its team's", async () => {
    const team = await addTeam();
    await rejectsWith(
      db.insert(portalProjects).values({
        portal: await addPortal(team),
        project,
        team,
        label: 'Stray',
        slug: 'stray'
      }),
      'portal_projects_project_team_fk'
    );
  });

  it("can't claim another team's portal", async () => {
    await rejectsWith(
      db.insert(portalProjects).values({
        portal: await addPortal(await addTeam()),
        project,
        team: projectTeam,
        label: 'Stray',
        slug: 'stray'
      }),
      'portal_projects_portal_team_fk'
    );
  });
});
