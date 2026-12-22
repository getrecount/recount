import { beforeEach, describe, expect, test, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import * as schema from 'db';

vi.mock('./database', async () =>
  (await import('@/test/database')).mockDatabase()
);

const { default: db } = await import('./database');
const { setPlugins } = await import('@/plugins');
const { seedProject, seedTeam, seedUser } = await import('@/test/seed');
const { deleteUser, getDeleteEligibility, updateUser } =
  await import('./users');

const userExists = async (id: string) =>
  (await db.select().from(schema.users).where(eq(schema.users.id, id)))
    .length === 1;

// Blocks every owned team until it's asked to resolve them.
const resolved = vi.fn((_userId: string, _teamIds: string[]) => undefined);
function withBlockingPlugin(resolution?: string) {
  let blocked = true;
  setPlugins([
    {
      name: 'test',
      accountDeletionBlockers: async (_user, teams) =>
        blocked
          ? teams.map((t) => ({
              team: t.id,
              message: `"${t.name}" is blocked`,
              resolution
            }))
          : [],
      resolveAccountDeletion: async (userId, teamIds) => {
        resolved(userId, teamIds);
        blocked = false;
      }
    }
  ]);
}

beforeEach(() => {
  setPlugins([]);
  resolved.mockClear();
});

describe('updateUser', () => {
  test("changes that person's name", async () => {
    const user = await seedUser();
    expect(await updateUser(user.id, 'Bob', 'Jones')).toMatchObject({
      id: user.id,
      email: user.email,
      firstName: 'Bob',
      lastName: 'Jones'
    });
  });

  test("throws NotFound for someone who doesn't exist", async () => {
    await expect(
      updateUser('00000000-0000-4000-8000-000000000000', 'Bob', 'Jones')
    ).rejects.toMatchObject({ name: 'NotFound' });
  });
});

describe('getDeleteEligibility', () => {
  test('counts the projects and members of each team they own', async () => {
    const team = await seedTeam();
    // Two of each: joining both would count them four times over.
    for (let i = 0; i < 2; i++) {
      await seedProject({ team: team.id });
      const member = await seedUser();
      await db
        .insert(schema.teamMembers)
        .values({ team: team.id, user: member.id });
    }
    // Belonging to a team isn't owning it.
    await db
      .insert(schema.teamMembers)
      .values({ team: (await seedTeam()).id, user: team.owner });

    expect(await getDeleteEligibility(team.owner)).toEqual([
      {
        teamId: team.id,
        teamName: team.name,
        projectCount: 2,
        memberCount: 2,
        blockers: []
      }
    ]);
  });

  test("puts each plugin's blockers on their team", async () => {
    const team = await seedTeam();
    withBlockingPlugin('It will be cleared');
    const [{ blockers }] = await getDeleteEligibility(team.owner);
    expect(blockers).toEqual([
      {
        message: `"${team.name}" is blocked`,
        resolution: 'It will be cleared'
      }
    ]);
  });
});

describe('deleteUser', () => {
  test('deletes them and the empty teams they own', async () => {
    const team = await seedTeam();
    const other = await seedTeam();
    await deleteUser(team.owner, false);
    expect(await userExists(team.owner)).toBe(false);
    expect(
      await db.select().from(schema.teams).where(eq(schema.teams.id, team.id))
    ).toEqual([]);
    expect(await userExists(other.owner)).toBe(true);
  });

  test('refuses while a team they own has projects', async () => {
    const team = await seedTeam();
    await seedProject({ team: team.id });
    await expect(deleteUser(team.owner, true)).rejects.toThrow('1 project(s)');
    expect(await userExists(team.owner)).toBe(true);
  });

  test("refuses while a plugin's blocker stands", async () => {
    const team = await seedTeam();
    withBlockingPlugin('It will be cleared');
    await expect(deleteUser(team.owner, false)).rejects.toThrow('is blocked');
    expect(resolved).not.toHaveBeenCalled();
    expect(await userExists(team.owner)).toBe(true);
  });

  test('has plugins resolve what they can, when asked to, then deletes', async () => {
    const team = await seedTeam();
    withBlockingPlugin('It will be cleared');
    await deleteUser(team.owner, true);
    expect(resolved).toHaveBeenCalledWith(team.owner, [team.id]);
    expect(await userExists(team.owner)).toBe(false);
  });

  test("refuses when a blocker can't be resolved, even if asked to", async () => {
    const team = await seedTeam();
    withBlockingPlugin();
    await expect(deleteUser(team.owner, true)).rejects.toThrow('is blocked');
    expect(resolved).not.toHaveBeenCalled();
    expect(await userExists(team.owner)).toBe(true);
  });
});
