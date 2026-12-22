// Against PGlite with the real migrations. S3 is stubbed.
import { beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import * as schema from 'db';
import { entitlementsFor } from '@/test/entitlementsFor';

vi.mock('./database', async () =>
  (await import('@/test/database')).mockDatabase()
);
const mockDeleteBrandingAsset = vi.hoisted(() =>
  vi.fn(async (_: { teamSlug: string; hash: string }) => undefined)
);
vi.mock('./s3', () => ({ deleteBrandingAsset: mockDeleteBrandingAsset }));
const mockDeleteReportFiles = vi.hoisted(() =>
  vi.fn(async (_: string[]) => true)
);
vi.mock('./reportFiles', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./reportFiles')>()),
  deleteReportFiles: mockDeleteReportFiles
}));

const { default: db } = await import('./database');
const {
  addPortalProject,
  createPortal,
  deletePortal,
  getPortals,
  getTeamPortalBySlug,
  removePortalProject,
  updatePortal,
  updatePortalProject
} = await import('./portals');
const { countPortalMembersForTeam } = await import('./portalMembers');
const { acceptProjectInvitation, createProjectInvitation } =
  await import('./projectInvitations');

let seq = 0;
let owner: string;

beforeAll(async () => {
  [{ id: owner }] = await db
    .insert(schema.users)
    .values({ email: 'owner@northwind.com', firstName: 'O', lastName: 'W' })
    .returning({ id: schema.users.id });
});

beforeEach(() => {
  mockDeleteBrandingAsset.mockClear();
  mockDeleteReportFiles.mockClear();
});

async function seedTeam(plan: 'none' | 'most' | 'all' = 'all') {
  seq += 1;
  const [team] = await db
    .insert(schema.teams)
    .values({ slug: `team-${seq}`, name: `Team ${seq}`, owner })
    .returning();
  await schema.setTeamEntitlements(
    db,
    team.id,
    entitlementsFor(
      plan,
      new Date('2026-01-01T00:00:00Z'),
      new Date('2027-01-01T00:00:00Z')
    )
  );
  return team;
}

async function seedProject(team: string, name?: string) {
  seq += 1;
  name ??= `Project ${seq}`;
  const [project] = await db
    .insert(schema.projects)
    .values({ slug: `project-${seq}`, name, team })
    .returning();
  return project;
}

async function linkOf(id: string) {
  const [link] = await db
    .select()
    .from(schema.portalProjects)
    .where(eq(schema.portalProjects.id, id));
  return link;
}

describe('createPortal', () => {
  test("is the team's, slugged from its name, and shows nothing yet", async () => {
    const team = await seedTeam();
    const portal = await createPortal({
      teamId: team.id,
      name: 'Bayside Physio'
    });
    expect(portal).toMatchObject({
      team: team.id,
      name: 'Bayside Physio',
      slug: 'bayside-physio',
      projects: []
    });
  });

  test.each(['!!!', '-'])(
    "refuses a name that makes no slug: '%s'",
    async (name) => {
      const team = await seedTeam();
      await expect(createPortal({ teamId: team.id, name })).rejects.toThrow(
        "can't be used"
      );
    }
  );

  test('refuses any portal to a team without the feature', async () => {
    const team = await seedTeam('none');
    await expect(
      createPortal({ teamId: team.id, name: 'First' })
    ).rejects.toThrow("Your team can't have client portals.");
  });

  test("refuses a portal past the limit, counting the team's", async () => {
    const team = await seedTeam('most');
    await createPortal({ teamId: team.id, name: 'First' });
    await expect(
      createPortal({ teamId: team.id, name: 'Second' })
    ).rejects.toThrow('Your team can have up to 1 client portal.');
  });
});

describe("a portal's projects", () => {
  test('are named as the project until the team names them', async () => {
    const team = await seedTeam();
    const project = await seedProject(team.id, 'Payments Platform');
    const portal = await createPortal({ teamId: team.id, name: 'Acme' });
    const link = await addPortalProject(portal.id, team.id, {
      projectId: project.id
    });
    expect(link).toMatchObject({
      label: 'Payments Platform',
      slug: 'payments-platform',
      projectSlug: project.slug,
      projectName: 'Payments Platform'
    });
  });

  test('take their slugs from their labels, unique in the portal', async () => {
    const team = await seedTeam();
    const portal = await createPortal({ teamId: team.id, name: 'Acme' });
    const slugs = [];
    for (const label of ['Your app', 'Your app', 'Reports', 'Traces']) {
      const project = await seedProject(team.id);
      slugs.push(
        (
          await addPortalProject(portal.id, team.id, {
            projectId: project.id,
            label
          })
        ).slug
      );
    }
    // A page's name is a project's like any other: the pages come after it.
    expect(slugs).toEqual(['your-app', 'your-app-2', 'reports', 'traces']);
  });

  test("can only be the portal's team's", async () => {
    const team = await seedTeam();
    const other = await seedTeam();
    const portal = await createPortal({ teamId: team.id, name: 'Acme' });
    const theirs = await seedProject(other.id);
    await expect(
      addPortalProject(portal.id, team.id, { projectId: theirs.id })
    ).rejects.toThrow('Project not found');
    await expect(
      addPortalProject(portal.id, other.id, { projectId: theirs.id })
    ).rejects.toThrow('Portal not found');
  });

  test('are each in a portal once', async () => {
    const team = await seedTeam();
    const project = await seedProject(team.id);
    const portal = await createPortal({ teamId: team.id, name: 'Acme' });
    await addPortalProject(portal.id, team.id, { projectId: project.id });
    await expect(
      addPortalProject(portal.id, team.id, {
        projectId: project.id,
        label: 'Again'
      })
    ).rejects.toThrow('already in this portal');
  });

  test('have their report rollups rebuilt when added or refiltered, not renamed', async () => {
    const team = await seedTeam();
    const project = await seedProject(team.id);
    const portal = await createPortal({ teamId: team.id, name: 'Acme' });
    const link = await addPortalProject(portal.id, team.id, {
      projectId: project.id,
      metadataFilter: { customer: 'acme' }
    });
    const added = (await linkOf(link.id)).rollupsRebuildAt;
    expect(added).not.toBeNull();

    await updatePortalProject(link.id, portal.id, team.id, {
      label: 'Renamed'
    });
    expect((await linkOf(link.id)).rollupsRebuildAt).toEqual(added);

    await updatePortalProject(link.id, portal.id, team.id, {
      metadataFilter: { customer: 'acme' }
    });
    expect((await linkOf(link.id)).rollupsRebuildAt).toEqual(added);

    await updatePortalProject(link.id, portal.id, team.id, {
      metadataFilter: { customer: 'globex' }
    });
    expect((await linkOf(link.id)).rollupsRebuildAt!.getTime()).toBeGreaterThan(
      added!.getTime()
    );
  });

  test('are still added when marking their rollups for a rebuild fails', async () => {
    const team = await seedTeam();
    const project = await seedProject(team.id);
    const portal = await createPortal({ teamId: team.id, name: 'Acme' });
    const execute = vi
      .spyOn(db, 'execute')
      .mockRejectedValueOnce(new Error('db busy'));
    try {
      const link = await addPortalProject(portal.id, team.id, {
        projectId: project.id
      });
      expect(await linkOf(link.id)).toBeDefined();
    } finally {
      execute.mockRestore();
    }
  });

  test("can't be updated once removed", async () => {
    const team = await seedTeam();
    const project = await seedProject(team.id);
    const portal = await createPortal({ teamId: team.id, name: 'Acme' });
    const link = await addPortalProject(portal.id, team.id, {
      projectId: project.id
    });
    await removePortalProject(link.id, portal.id, team.id);
    expect(
      await updatePortalProject(link.id, portal.id, team.id, { label: 'X' })
    ).toBeNull();
  });

  test('come back with the portal, in the order they were added', async () => {
    const team = await seedTeam();
    const portal = await createPortal({ teamId: team.id, name: 'Acme' });
    for (const label of ['Booking app', 'Payments']) {
      const project = await seedProject(team.id);
      await addPortalProject(portal.id, team.id, {
        projectId: project.id,
        label
      });
    }
    const found = await getTeamPortalBySlug(team.slug, 'acme');
    expect(found?.team.id).toBe(team.id);
    expect(found?.projects.map((p) => p.label)).toEqual([
      'Booking app',
      'Payments'
    ]);
    const [listed] = await getPortals(team.id);
    expect(listed.projects.map((p) => p.label)).toEqual([
      'Booking app',
      'Payments'
    ]);
    expect(await getTeamPortalBySlug(team.slug, 'nobody')).toBeNull();
  });

  test('go one at a time, with their report files', async () => {
    const team = await seedTeam();
    const portal = await createPortal({ teamId: team.id, name: 'Acme' });
    const [a, b] = await Promise.all(
      ['A', 'B'].map(async (label) =>
        addPortalProject(portal.id, team.id, {
          projectId: (await seedProject(team.id)).id,
          label
        })
      )
    );
    // An export: a report with no template behind it.
    const [report] = await db
      .insert(schema.reports)
      .values({
        project: a.project,
        kind: 'export',
        definition: { name: 'Export' },
        portal: a.id,
        scheduled: false,
        periodStart: new Date('2026-09-01T00:00:00Z'),
        periodEnd: new Date('2026-10-01T00:00:00Z'),
        timezone: 'UTC',
        resolvedFilter: {},
        final: true
      })
      .returning();

    await removePortalProject(a.id, portal.id, team.id);
    expect(await linkOf(a.id)).toBeUndefined();
    expect(await linkOf(b.id)).toBeDefined();
    expect(mockDeleteReportFiles).toHaveBeenCalledWith([
      `reports/${a.project}/${report.id}/`
    ]);
  });
});

describe('updatePortal', () => {
  test("deletes a replaced logo nothing else in the team uses, and keeps one that's shared", async () => {
    const team = await seedTeam();
    const first = await createPortal({
      teamId: team.id,
      name: 'First',
      branding: { logo: 'shared' }
    });
    await createPortal({
      teamId: team.id,
      name: 'Second',
      branding: { logo: 'shared' }
    });
    await updatePortal(first.id, team, { branding: { logo: 'own' } });
    expect(mockDeleteBrandingAsset).not.toHaveBeenCalled();
    await updatePortal(first.id, team, { branding: null });
    expect(mockDeleteBrandingAsset).toHaveBeenCalledWith({
      teamSlug: team.slug,
      hash: 'own'
    });
  });

  test("leaves another team's portal alone", async () => {
    const team = await seedTeam();
    const other = await seedTeam();
    const portal = await createPortal({ teamId: team.id, name: 'Acme' });
    expect(await updatePortal(portal.id, other, { name: 'Taken' })).toBeNull();
  });
});

describe('deletePortal', () => {
  test('refuses while it has users, or anyone waiting to be one', async () => {
    const team = await seedTeam();
    const portal = await createPortal({ teamId: team.id, name: 'Acme' });
    await db
      .insert(schema.portalMembers)
      .values({ portal: portal.id, user: owner });
    await expect(deletePortal(portal.id, team)).rejects.toThrow(
      "Remove this portal's users"
    );
    await db
      .delete(schema.portalMembers)
      .where(eq(schema.portalMembers.portal, portal.id));

    await db.insert(schema.portalInvitations).values({
      portal: portal.id,
      email: 'sam@example.com',
      token: `tok-${portal.id}`,
      invitedBy: owner,
      dateExpires: new Date(Date.now() + 86_400_000)
    });
    await expect(deletePortal(portal.id, team)).rejects.toThrow(
      'revoke its pending invitations'
    );
    expect(await getTeamPortalBySlug(team.slug, 'acme')).not.toBeNull();
  });

  test('goes with invitations that have lapsed', async () => {
    const team = await seedTeam();
    const portal = await createPortal({ teamId: team.id, name: 'Acme' });
    await db.insert(schema.portalInvitations).values({
      portal: portal.id,
      email: 'sam@example.com',
      token: `tok-${portal.id}`,
      invitedBy: owner,
      dateExpires: new Date(Date.now() - 1000)
    });
    await deletePortal(portal.id, team);
    expect(await getTeamPortalBySlug(team.slug, 'acme')).toBeNull();
  });

  test("doesn't fail when its logo can't be deleted", async () => {
    const team = await seedTeam();
    const portal = await createPortal({
      teamId: team.id,
      name: 'Acme',
      branding: { logo: 'abc' }
    });
    mockDeleteBrandingAsset.mockRejectedValueOnce(new Error('s3 down'));
    await expect(deletePortal(portal.id, team)).resolves.toBeUndefined();
    expect(await getTeamPortalBySlug(team.slug, 'acme')).toBeNull();
  });

  test('takes its projects and logo with it, but not the projects themselves', async () => {
    const team = await seedTeam();
    const project = await seedProject(team.id);
    const portal = await createPortal({
      teamId: team.id,
      name: 'Acme',
      branding: { logo: 'abc' }
    });
    const link = await addPortalProject(portal.id, team.id, {
      projectId: project.id
    });
    await deletePortal(portal.id, team);
    expect(await linkOf(link.id)).toBeUndefined();
    expect(
      await db.query.projects.findFirst({
        where: eq(schema.projects.id, project.id)
      })
    ).toBeDefined();
    expect(mockDeleteBrandingAsset).toHaveBeenCalledWith({
      teamSlug: team.slug,
      hash: 'abc'
    });
  });
});

async function seedUser() {
  seq += 1;
  const [user] = await db
    .insert(schema.users)
    .values({ email: `u${seq}@example.com`, firstName: 'U', lastName: 'U' })
    .returning();
  return user;
}

describe('countPortalMembersForTeam', () => {
  test("counts people, once however many of the team's portals they're in", async () => {
    const team = await seedTeam();
    const [first, second] = await Promise.all(
      ['First', 'Second'].map((name) => createPortal({ teamId: team.id, name }))
    );
    const [jo, sam] = [await seedUser(), await seedUser()];
    await db.insert(schema.portalMembers).values([
      { portal: first.id, user: jo.id },
      { portal: second.id, user: jo.id },
      { portal: second.id, user: sam.id }
    ]);
    expect(await countPortalMembersForTeam(team.id)).toBe(2);
  });
});

describe("a portal's invitations", () => {
  test('are sent afresh when asked again, once the last one lapsed', async () => {
    const team = await seedTeam();
    const portal = await createPortal({ teamId: team.id, name: 'Acme' });
    const first = await createProjectInvitation({
      email: 'sam@example.com',
      invitedById: owner,
      portalId: portal.id
    });
    await db
      .update(schema.portalInvitations)
      .set({ dateExpires: new Date(Date.now() - 1000) })
      .where(eq(schema.portalInvitations.id, first.id));
    const again = await createProjectInvitation({
      email: 'sam@example.com',
      invitedById: owner,
      portalId: portal.id
    });
    expect(again.id).toBe(first.id);
    expect(again.token).not.toBe(first.token);
    expect(again.dateExpires.getTime()).toBeGreaterThan(Date.now());
  });

  test("can't be accepted once the portal's gone", async () => {
    const team = await seedTeam();
    const portal = await createPortal({ teamId: team.id, name: 'Acme' });
    const invitation = await createProjectInvitation({
      email: 'sam@example.com',
      invitedById: owner,
      portalId: portal.id
    });
    const user = await seedUser();
    // As if deleted between reading the invitation and accepting it.
    await db.delete(schema.portals).where(eq(schema.portals.id, portal.id));
    expect(
      await acceptProjectInvitation(invitation, user.id, 'sam@example.com')
    ).toEqual({ ok: false, reason: 'This portal no longer exists' });
  });
});
