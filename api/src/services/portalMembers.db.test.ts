import { afterEach, describe, expect, test, vi } from 'vitest';
import * as schema from 'db';

vi.mock('./database', async () =>
  (await import('@/test/database')).mockDatabase()
);

const { default: db } = await import('./database');
const { setPlugins } = await import('@/plugins');
const { seedPortal, seedTeam, seedUser } = await import('@/test/seed');
const { getPortalMembershipsForUser } = await import('./portalMembers');

type Portal = typeof schema.portals.$inferSelect;

async function memberOf(...portals: Portal[]) {
  const user = await seedUser();
  await db
    .insert(schema.portalMembers)
    .values(portals.map((p) => ({ portal: p.id, user: user.id })));
  return user.id;
}

afterEach(() => {
  setPlugins([]);
  vi.unstubAllEnvs();
});

describe('getPortalMembershipsForUser', () => {
  test("lists the portals they're in, by team then name", async () => {
    const acme = await seedTeam({ name: 'Acme' });
    const zenith = await seedTeam({ name: 'Zenith' });
    const user = await memberOf(
      await seedPortal({ team: zenith.id, name: 'Audit' }),
      await seedPortal({ team: acme.id, name: 'Tax' }),
      await seedPortal({ team: acme.id, name: 'Claims' })
    );
    await seedPortal({ team: acme.id, name: 'Not theirs' });

    const listed = await getPortalMembershipsForUser(user);
    expect(listed.map((m) => [m.teamName, m.portalName])).toEqual([
      ['Acme', 'Claims'],
      ['Acme', 'Tax'],
      ['Zenith', 'Audit']
    ]);
  });

  test('is empty for someone in none', async () => {
    expect(await getPortalMembershipsForUser((await seedUser()).id)).toEqual(
      []
    );
  });

  test('gives each its link and branding, with the logo on the CDN', async () => {
    vi.stubEnv('CDN_BASE_URL', 'https://cdn.recount.example.org');
    const team = await seedTeam();
    const logo = 'a'.repeat(64);
    const portal = await seedPortal({
      team: team.id,
      name: 'Acme Auditors',
      description: 'Read-only audit access',
      branding: { accent: '#123456', logo }
    });

    const [membership] = await getPortalMembershipsForUser(
      await memberOf(portal)
    );
    expect(membership).toMatchObject({
      portalId: portal.id,
      portalSlug: portal.slug,
      teamSlug: team.slug,
      portalUrl: `http://${team.slug}.localhost:5173/${portal.slug}`,
      branding: {
        title: 'Acme Auditors',
        description: 'Read-only audit access',
        logo: `https://cdn.recount.example.org/branding/${team.slug}/_portals/${logo}.png`,
        background: null,
        card: null,
        accent: '#123456'
      }
    });
  });

  test('leaves unset what a portal has no branding for', async () => {
    const portal = await seedPortal();
    const [{ branding }] = await getPortalMembershipsForUser(
      await memberOf(portal)
    );
    expect(branding).toEqual({
      title: portal.name,
      description: null,
      logo: null,
      background: null,
      card: null,
      accent: null
    });
  });

  test('links to another host when a plugin gives one', async () => {
    const team = await seedTeam();
    const own = await seedPortal({ team: team.id });
    const user = await memberOf(own);
    setPlugins([
      {
        name: 'domains',
        portalHosts: {
          teamForHostname: async () => null,
          hostnameForTeam: async (slug) =>
            slug === team.slug ? 'portals.acme.example' : null
        }
      }
    ]);
    const [{ portalUrl }] = await getPortalMembershipsForUser(user);
    expect(portalUrl).toBe(`https://portals.acme.example/${own.slug}`);
  });
});
