import { describe, expect, test, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import * as schema from 'db';

vi.mock('./database', async () =>
  (await import('@/test/database')).mockDatabase()
);

const { default: db } = await import('./database');
const { seedPortal, seedTeam, seedUser } = await import('@/test/seed');
const {
  acceptProjectInvitation,
  createProjectInvitation,
  declineProjectInvitation,
  getProjectInvitationByToken,
  getProjectInvitations,
  revokeProjectInvitation
} = await import('./projectInvitations');

const PAST = new Date('2020-01-01T00:00:00Z');
const NOT_FOUND = { ok: false, reason: 'Invitation not found' };

async function invited(
  email: string,
  portal?: typeof schema.portals.$inferSelect
) {
  const inviter = await seedUser({ firstName: 'Alice', lastName: 'Smith' });
  const to = portal ?? (await seedPortal());
  const invitation = await createProjectInvitation({
    email,
    invitedById: inviter.id,
    portalId: to.id
  });
  return { portal: to, invitation };
}

async function expire(id: string) {
  const [invitation] = await db
    .update(schema.portalInvitations)
    .set({ dateExpires: PAST })
    .where(eq(schema.portalInvitations.id, id))
    .returning();
  return invitation;
}

const membersOf = async (portal: string) =>
  (
    await db
      .select()
      .from(schema.portalMembers)
      .where(eq(schema.portalMembers.portal, portal))
  ).map((m) => m.user);

describe('inviting a client to a portal', () => {
  test('again replaces the first, with a new link and a new week', async () => {
    const { portal, invitation: first } = await invited('client@example.com');
    await expire(first.id);
    const { invitation: second } = await invited('client@example.com', portal);

    expect(second.token).not.toBe(first.token);
    expect(second.dateExpires.getTime()).toBeGreaterThan(Date.now());
    expect(await getProjectInvitationByToken(first.token)).toBeNull();
    expect(await getProjectInvitations(portal.id)).toMatchObject([
      { token: second.token, inviterName: 'Alice Smith' }
    ]);
  });

  test("lists one portal's, without the expired", async () => {
    const { portal, invitation } = await invited('a@example.com');
    const lapsed = await invited('b@example.com', portal);
    await expire(lapsed.invitation.id);
    await invited('c@example.com');
    const listed = await getProjectInvitations(portal.id);
    expect(listed.map((i) => i.id)).toEqual([invitation.id]);
  });
});

describe('getProjectInvitationByToken', () => {
  test('says what the invitation page shows', async () => {
    const team = await seedTeam();
    const portal = await seedPortal({
      team: team.id,
      name: 'Acme Auditors',
      description: 'Read-only audit access',
      branding: { accent: '#123456' }
    });
    const { invitation } = await invited('client@example.com', portal);

    expect(await getProjectInvitationByToken(invitation.token)).toMatchObject({
      portal: portal.id,
      teamSlug: team.slug,
      inviterName: 'Alice Smith',
      portalName: 'Acme Auditors',
      portalSlug: portal.slug,
      portalDescription: 'Read-only audit access',
      portalBranding: {
        logo: null,
        background: null,
        card: null,
        accent: '#123456'
      }
    });
  });

  test('leaves every colour unset for a portal without branding', async () => {
    const { invitation } = await invited('client@example.com');
    expect(
      (await getProjectInvitationByToken(invitation.token))?.portalBranding
    ).toEqual({ logo: null, background: null, card: null, accent: null });
  });

  test('is null for a token no one has', async () => {
    expect(await getProjectInvitationByToken('no-such-token')).toBeNull();
  });
});

describe('accepting', () => {
  test('opens the portal to them, and uses the invitation up', async () => {
    const user = await seedUser({ email: 'joiner@example.com' });
    const { portal, invitation } = await invited('Joiner@Example.com');
    expect(
      await acceptProjectInvitation(invitation, user.id, user.email)
    ).toEqual({ ok: true });
    expect(await membersOf(portal.id)).toEqual([user.id]);
    expect(await getProjectInvitationByToken(invitation.token)).toBeNull();
  });

  test("refuses, and clears, one that's expired", async () => {
    const user = await seedUser();
    const { portal, invitation } = await invited(user.email);
    expect(
      await acceptProjectInvitation(
        await expire(invitation.id),
        user.id,
        user.email
      )
    ).toEqual({ ok: false, reason: 'Invitation has expired' });
    expect(await membersOf(portal.id)).toEqual([]);
    expect(await getProjectInvitationByToken(invitation.token)).toBeNull();
  });

  test("won't let one person take another's", async () => {
    const user = await seedUser();
    const { portal, invitation } = await invited('someone-else@example.com');
    expect(
      await acceptProjectInvitation(invitation, user.id, user.email)
    ).toEqual(NOT_FOUND);
    expect(await membersOf(portal.id)).toEqual([]);
  });

  test('says so when the portal has gone meanwhile', async () => {
    const user = await seedUser();
    const { portal, invitation } = await invited(user.email);
    await db.delete(schema.portals).where(eq(schema.portals.id, portal.id));
    expect(
      await acceptProjectInvitation(invitation, user.id, user.email)
    ).toEqual({ ok: false, reason: 'This portal no longer exists' });
  });
});

describe('declining and revoking', () => {
  test('only the person invited can decline', async () => {
    const { invitation } = await invited('decliner@example.com');
    const { token } = invitation;
    expect(await declineProjectInvitation(token, 'x@example.com')).toEqual(
      NOT_FOUND
    );
    expect(await getProjectInvitationByToken(token)).not.toBeNull();
    expect(
      await declineProjectInvitation(token, 'decliner@example.com')
    ).toEqual({ ok: true });
    expect(await getProjectInvitationByToken(token)).toBeNull();
  });

  test("only through the portal it's for can it be revoked", async () => {
    const { portal, invitation } = await invited('revoked@example.com');
    await revokeProjectInvitation(invitation.id, (await seedPortal()).id);
    expect(await getProjectInvitationByToken(invitation.token)).not.toBeNull();
    await revokeProjectInvitation(invitation.id, portal.id);
    expect(await getProjectInvitationByToken(invitation.token)).toBeNull();
  });
});
