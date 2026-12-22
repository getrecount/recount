// Against PGlite with the real migrations: names and emails are shown, never
// sign-in addresses.
import { beforeAll, describe, expect, test, vi } from 'vitest';
import * as schema from 'db';

vi.mock('./database', async () =>
  (await import('@/test/database')).mockDatabase()
);

const { default: db } = await import('./database');
const { getTeamMembers } = await import('./teams');
const { getPortalMembers } = await import('./portalMembers');

const IP = '203.0.113.7';
const SIGNED_IN = new Date('2026-11-12T22:30:00.000Z');

let owner: string;
let team: string;
let portal: string;

beforeAll(async () => {
  // Everyone has signed in from the same address; it mustn't show for any of them.
  const [ownerRow, member, client] = await db
    .insert(schema.users)
    .values(
      ['owner', 'member', 'client'].map((name) => ({
        email: `${name}@northwind.com`,
        firstName: name,
        lastName: 'Lee',
        lastSignInAt: SIGNED_IN,
        lastSignInIp: IP
      }))
    )
    .returning({ id: schema.users.id });
  owner = ownerRow.id;
  [{ id: team }] = await db
    .insert(schema.teams)
    .values({ slug: 'northwind', name: 'Northwind', owner })
    .returning({ id: schema.teams.id });
  await db
    .insert(schema.teamMembers)
    .values({ team, user: member.id, role: 'developer' });
  [{ id: portal }] = await db
    .insert(schema.portals)
    .values({ team, slug: 'bayside', name: 'Bayside' })
    .returning({ id: schema.portals.id });
  await db.insert(schema.portalMembers).values({ portal, user: client.id });
});

// Nothing about a sign-in, under any name.
function expectNoSignIn(listed: unknown) {
  const json = JSON.stringify(listed);
  expect(json).not.toContain(IP);
  expect(json).not.toContain(SIGNED_IN.toISOString());
  expect(json).not.toMatch(/lastSignIn/i);
}

describe("people aren't shown where anyone last signed in", () => {
  test("in a team's members, owner included", async () => {
    const members = await getTeamMembers(team, owner);
    expect(members.map((m) => m.email)).toEqual(
      expect.arrayContaining(['owner@northwind.com', 'member@northwind.com'])
    );
    expectNoSignIn(members);
  });

  test("in a portal's members", async () => {
    const members = await getPortalMembers(portal);
    expect(members.map((m) => m.userEmail)).toEqual(['client@northwind.com']);
    expectNoSignIn(members);
  });
});
