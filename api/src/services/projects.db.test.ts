import { beforeEach, describe, expect, test, vi } from 'vitest';
import * as schema from 'db';

vi.mock('./database', async () =>
  (await import('@/test/database')).mockDatabase()
);
const deleteFiles = vi.hoisted(() => vi.fn(async (_: string[]) => undefined));
vi.mock('./storedFiles', () => ({ deleteFiles }));

const { default: db } = await import('./database');
const { seedProject, seedTeam, seedUser } = await import('@/test/seed');
const {
  countProjectsForTeam,
  createProject,
  deleteProject,
  fillActivityDays,
  getProjectActivityForTeam,
  getProjectByIdForUser,
  getProjectForUser,
  getProjectsForTeam,
  updateProject
} = await import('./projects');

const queuedDeletions = async () =>
  (await db.select().from(schema.pendingDeletions)).map((d) => d.path);

beforeEach(() => deleteFiles.mockClear());

describe('createProject', () => {
  test('makes a slug from the name', async () => {
    const team = await seedTeam();
    expect(await createProject('My Cool Project!', team.id)).toMatchObject({
      name: 'My Cool Project!',
      slug: 'my-cool-project',
      team: team.id
    });
  });

  test.each(['!!!', '-', ' - '])(
    "refuses a name that makes no slug: '%s'",
    async (name) => {
      const team = await seedTeam();
      await expect(createProject(name, team.id)).rejects.toThrow(
        'choose a different project name'
      );
      expect(await countProjectsForTeam(team.id)).toBe(0);
    }
  );

  // The team's own pages are behind /-/, so a project can have their names.
  test.each(['Users', 'Management', 'Portals'])(
    'takes a name a team page has: %s',
    async (name) => {
      const team = await seedTeam();
      const { slug } = await createProject(name, team.id);
      expect(slug).toBe(name.toLowerCase());
    }
  );

  test('uses the timezone given, or else the default', async () => {
    const team = await seedTeam();
    const given = await createProject('In Perth', team.id, 'Australia/Perth');
    const defaulted = await createProject('Anywhere', team.id);
    expect(given.timezone).toBe('Australia/Perth');
    expect(defaulted.timezone).toBe('Australia/Sydney');
  });
});

describe('finding projects', () => {
  test("lists and counts one team's", async () => {
    const team = await seedTeam();
    const a = await seedProject({ team: team.id });
    const b = await seedProject({ team: team.id });
    await seedProject();

    const ids = (await getProjectsForTeam(team.id)).map((p) => p.id);
    expect(ids.sort()).toEqual([a.id, b.id].sort());
    expect(await countProjectsForTeam(team.id)).toBe(2);
  });

  test("opens for the team's owner and members, with their role", async () => {
    const team = await seedTeam();
    const project = await seedProject({ team: team.id });
    const admin = await seedUser();
    await db
      .insert(schema.teamMembers)
      .values({ team: team.id, user: admin.id, role: 'admin' });

    expect(
      await getProjectForUser(team.slug, project.slug, team.owner)
    ).toMatchObject({
      team: { id: team.id },
      project: { id: project.id },
      role: 'owner'
    });
    expect(
      (await getProjectForUser(team.slug, project.slug, admin.id))?.role
    ).toBe('admin');
    for (const user of [team.owner, admin.id]) {
      expect((await getProjectByIdForUser(project.id, user))?.id).toBe(
        project.id
      );
    }
  });

  test("doesn't open for anyone outside the team", async () => {
    const team = await seedTeam();
    const project = await seedProject({ team: team.id });
    const other = await seedTeam();
    expect(
      await getProjectForUser(team.slug, project.slug, other.owner)
    ).toBeNull();
    expect(await getProjectByIdForUser(project.id, other.owner)).toBeNull();
  });

  test('tells apart projects with the same slug in different teams', async () => {
    const owner = (await seedUser()).id;
    const teams = [await seedTeam({ owner }), await seedTeam({ owner })];
    for (const team of teams) {
      const { id } = await seedProject({ team: team.id, slug: 'quotes' });
      const found = await getProjectForUser(team.slug, 'quotes', owner);
      expect(found?.project.id).toBe(id);
    }
  });
});

describe('updateProject', () => {
  test('renames only that project, keeping its slug and timezone', async () => {
    const project = await seedProject({ timezone: 'Australia/Perth' });
    const neighbour = await seedProject({ team: project.team });

    expect(await updateProject(project.id, 'New Name')).toMatchObject({
      id: project.id,
      name: 'New Name',
      slug: project.slug,
      timezone: 'Australia/Perth'
    });
    const names = (await getProjectsForTeam(project.team)).map((p) => p.name);
    expect(names.sort()).toEqual(['New Name', neighbour.name].sort());
  });
});

describe('deleteProject', () => {
  test('deletes it and its report and archive files, not its neighbours', async () => {
    const project = await seedProject();
    const neighbour = await seedProject({ team: project.team });

    await deleteProject(project.id);

    const left = await getProjectsForTeam(project.team);
    expect(left.map((p) => p.id)).toEqual([neighbour.id]);
    const files = [`reports/${project.id}/`, `archive/${project.id}/`];
    expect(deleteFiles).toHaveBeenCalledWith(files);
    // For the purge job, in case that failed.
    expect(await queuedDeletions()).toEqual(files);
  });
});

describe('fillActivityDays', () => {
  test('returns 30 days ending today, oldest first, zero-filled', () => {
    const days = fillActivityDays('2026-10-01', new Map([['2026-09-30', 5]]));
    expect(days).toHaveLength(30);
    expect(days[0]).toEqual({ date: '2026-09-02', count: 0 });
    expect(days.at(-2)).toEqual({ date: '2026-09-30', count: 5 });
    expect(days.at(-1)).toEqual({ date: '2026-10-01', count: 0 });
  });

  test('crosses month and year boundaries', () => {
    const days = fillActivityDays('2027-01-03', new Map());
    expect(days.slice(-4).map((d) => d.date)).toEqual([
      '2026-12-31',
      '2027-01-01',
      '2027-01-02',
      '2027-01-03'
    ]);
  });

  test('ignores counts outside the window', () => {
    const days = fillActivityDays('2026-10-01', new Map([['2026-08-01', 9]]));
    expect(days.every((d) => d.count === 0)).toBe(true);
  });
});

describe('getProjectActivityForTeam', () => {
  const DAY = 24 * 60 * 60 * 1000;

  async function addTrace(
    project: string,
    dateCreated: Date,
    dateExpires = new Date('2099-01-01T00:00:00Z')
  ) {
    await db
      .insert(schema.traces)
      .values({ project, name: 'Quote', dateCreated, dateExpires });
  }

  test("counts each project's unexpired traces by its own days", async () => {
    const team = await seedTeam();
    const busy = await seedProject({ team: team.id });
    const quiet = await seedProject({ team: team.id });
    // The database compares these with its own clock, so they're relative to now.
    const latest = new Date(Date.now() - 2 * DAY);
    await addTrace(busy.id, latest);
    await addTrace(busy.id, latest);
    await addTrace(busy.id, new Date(Date.now() - 40 * DAY));
    await addTrace(busy.id, new Date(), new Date(Date.now() - DAY));
    await addTrace((await seedProject()).id, latest);

    const activity = new Map(
      (await getProjectActivityForTeam(team.id)).map((a) => [a.projectId, a])
    );

    expect([...activity.keys()].sort()).toEqual([busy.id, quiet.id].sort());
    expect(activity.get(busy.id)!.lastTraceAt).toEqual(latest);
    expect(activity.get(busy.id)!.days.filter((d) => d.count > 0)).toEqual([
      { date: latest.toISOString().slice(0, 10), count: 2 }
    ]);
    expect(activity.get(quiet.id)!.lastTraceAt).toBeNull();
    expect(activity.get(quiet.id)!.days).toHaveLength(30);
  });

  test("puts a trace on the day it was in the project's timezone", async () => {
    const project = await seedProject({ timezone: 'Pacific/Kiritimati' });
    // 11:00 UTC is already the next day there, 14 hours ahead.
    const utcDay = new Date(Date.now() - 5 * DAY).toISOString().slice(0, 10);
    await addTrace(project.id, new Date(`${utcDay}T11:00:00Z`));

    const [{ days }] = await getProjectActivityForTeam(project.team);
    const next = new Date(Date.parse(utcDay) + DAY).toISOString().slice(0, 10);
    expect(days.filter((d) => d.count > 0)).toEqual([{ date: next, count: 1 }]);
  });

  test('is empty for a team with no projects', async () => {
    expect(await getProjectActivityForTeam((await seedTeam()).id)).toEqual([]);
  });
});
