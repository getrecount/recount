import { beforeEach, describe, expect, test, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import * as schema from 'db';

vi.mock('./database', async () =>
  (await import('@/test/database')).mockDatabase()
);
const deleteBrandingAsset = vi.hoisted(() =>
  vi.fn(async (_: { teamSlug: string; hash: string }) => undefined)
);
vi.mock('./s3', () => ({ deleteBrandingAsset }));

const { default: db } = await import('./database');
const { setPlugins } = await import('@/plugins');
const { seedPortal, seedProject, seedTeam, seedUser } =
  await import('@/test/seed');
const {
  countMembersForTeam,
  createTeam,
  deleteTeam,
  getMemberForTeam,
  getOwnerEmail,
  getTeamForUser,
  getTeamMembers,
  getTeamsForUser,
  removeMember,
  transferOwnership,
  updateMemberRole
} = await import('./teams');

type Role = (typeof schema.teamMemberRole.enumValues)[number];

async function addMember(team: string, role: Role = 'member') {
  const user = await seedUser();
  await db.insert(schema.teamMembers).values({ team, user: user.id, role });
  return user;
}

async function invite(team: string, invitedBy: string, dateExpires: Date) {
  const email = `invited-${crypto.randomUUID()}@example.com`;
  await db.insert(schema.invitations).values({
    team,
    email,
    invitedBy,
    token: crypto.randomUUID(),
    dateExpires
  });
  return email;
}

const teamExists = async (id: string) =>
  (await db.select().from(schema.teams).where(eq(schema.teams.id, id)))
    .length === 1;

const roles = async (team: string) =>
  Object.fromEntries(
    (
      await db
        .select()
        .from(schema.teamMembers)
        .where(eq(schema.teamMembers.team, team))
    ).map((m) => [m.user, m.role])
  );

const HOUR = 60 * 60 * 1000;
const tomorrow = () => new Date(Date.now() + 24 * HOUR);
const yesterday = () => new Date(Date.now() - 24 * HOUR);

beforeEach(() => {
  setPlugins([]);
  deleteBrandingAsset.mockReset();
  deleteBrandingAsset.mockResolvedValue(undefined);
});

describe('createTeam', () => {
  test('makes the team, with a slug from its name', async () => {
    const owner = await seedUser();
    const team = await createTeam('My Cool Team!', owner.id);
    expect(team).toMatchObject({
      name: 'My Cool Team!',
      slug: 'my-cool-team',
      owner: owner.id
    });
    expect(await teamExists(team.id)).toBe(true);
  });

  test("makes no team when a plugin's setup for it fails", async () => {
    const owner = await seedUser();
    setPlugins([
      {
        name: 'test',
        onTeamCreated: async () => {
          throw new Error('Plugin down');
        }
      }
    ]);
    await expect(createTeam('Half Made', owner.id)).rejects.toThrow(
      'Plugin down'
    );
    expect(await getTeamsForUser(owner.id)).toEqual([]);
  });

  test.each([
    ['a reserved subdomain', 'App'],
    ['nothing', '   ']
  ])('refuses a name whose slug is %s', async (_, name) => {
    const owner = await seedUser();
    await expect(createTeam(name, owner.id)).rejects.toMatchObject({
      name: 'BadRequest'
    });
    expect(await getTeamsForUser(owner.id)).toEqual([]);
  });
});

describe("a person's teams", () => {
  test("are those they own or belong to, and no one else's", async () => {
    const user = await seedUser();
    const owned = await seedTeam({ owner: user.id });
    const joined = await seedTeam();
    await db
      .insert(schema.teamMembers)
      .values({ team: joined.id, user: user.id });
    await seedTeam();

    const ids = (await getTeamsForUser(user.id)).map((t) => t.id);
    expect(ids.sort()).toEqual([owned.id, joined.id].sort());
  });

  test('come with their role in each', async () => {
    const team = await seedTeam();
    const admin = await addMember(team.id, 'admin');
    expect((await getTeamForUser(team.slug, team.owner))?.role).toBe('owner');
    expect((await getTeamForUser(team.slug, admin.id))?.role).toBe('admin');
  });

  test("can't be opened by someone outside them", async () => {
    const team = await seedTeam();
    const other = await seedTeam();
    expect(await getTeamForUser(team.slug, other.owner)).toBeNull();
    expect(await getTeamForUser('no-such-team', team.owner)).toBeNull();
  });
});

describe('deleteTeam', () => {
  test('deletes it and all it holds, leaving other teams', async () => {
    const team = await seedTeam();
    const project = await seedProject({ team: team.id });
    const other = await seedTeam();

    await deleteTeam(team);

    expect(await teamExists(team.id)).toBe(false);
    expect(await teamExists(other.id)).toBe(true);
    expect(
      await db
        .select()
        .from(schema.projects)
        .where(eq(schema.projects.id, project.id))
    ).toEqual([]);
  });

  test("keeps the team when a plugin won't let it go", async () => {
    const team = await seedTeam();
    setPlugins([
      {
        name: 'test',
        beforeTeamDeleted: async () => {
          throw new Error('Plugin down');
        }
      }
    ]);
    await expect(deleteTeam(team)).rejects.toThrow('Plugin down');
    expect(await teamExists(team.id)).toBe(true);
  });

  test("clears up its portals' logos", async () => {
    const team = await seedTeam();
    await seedPortal({ team: team.id, branding: { logo: 'hash-1' } });
    await seedPortal({ team: team.id });
    await deleteTeam(team);
    expect(deleteBrandingAsset.mock.calls).toEqual([
      [{ teamSlug: team.slug, hash: 'hash-1' }]
    ]);
  });

  test("still goes when a logo can't be deleted", async () => {
    const team = await seedTeam();
    await seedPortal({ team: team.id, branding: { logo: 'hash-1' } });
    deleteBrandingAsset.mockRejectedValueOnce(new Error('s3 down'));
    await deleteTeam(team);
    expect(await teamExists(team.id)).toBe(false);
  });
});

describe("a team's members", () => {
  test('are its owner, those who joined and those invited', async () => {
    const team = await seedTeam();
    const admin = await addMember(team.id, 'admin');
    const invited = await invite(team.id, team.owner, tomorrow());
    await invite(team.id, team.owner, yesterday());
    await addMember((await seedTeam()).id);

    const members = await getTeamMembers(team.id, team.owner);

    expect(members.map((m) => [m.email, m.role, m.status])).toEqual([
      [await getOwnerEmail(team.owner), 'owner', 'active'],
      [admin.email, 'admin', 'active'],
      [invited, 'member', 'pending']
    ]);
    expect(await countMembersForTeam(team.id)).toBe(3);
  });

  test('are looked up, changed and removed one team at a time', async () => {
    const team = await seedTeam();
    const other = await seedTeam();
    const user = await addMember(team.id);
    const colleague = await addMember(team.id);
    await db
      .insert(schema.teamMembers)
      .values({ team: other.id, user: user.id });

    await updateMemberRole(team.id, user.id, 'developer');
    expect((await getMemberForTeam(team.id, user.id))?.role).toBe('developer');
    expect(await roles(other.id)).toEqual({ [user.id]: 'member' });

    await removeMember(team.id, user.id);
    expect(await getMemberForTeam(team.id, user.id)).toBeUndefined();
    expect(await roles(team.id)).toEqual({ [colleague.id]: 'member' });
    expect(await roles(other.id)).toEqual({ [user.id]: 'member' });
  });
});

describe('transferOwnership', () => {
  test('swaps the two: the new owner stops being a member, the old becomes an admin', async () => {
    const team = await seedTeam();
    const next = await addMember(team.id, 'developer');
    const bystander = await addMember(team.id);

    await transferOwnership(team.id, next.id, team.owner);

    expect((await getTeamForUser(team.slug, next.id))?.role).toBe('owner');
    expect(await roles(team.id)).toEqual({
      [team.owner]: 'admin',
      [bystander.id]: 'member'
    });
  });

  test('copes with the old owner already being listed as a member', async () => {
    const team = await seedTeam();
    const next = await addMember(team.id);
    await db
      .insert(schema.teamMembers)
      .values({ team: team.id, user: team.owner });
    await transferOwnership(team.id, next.id, team.owner);
    expect(await roles(team.id)).toEqual({ [team.owner]: 'admin' });
  });
});
