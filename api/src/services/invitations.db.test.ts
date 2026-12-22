import { beforeEach, describe, expect, test, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import * as schema from 'db';

vi.mock('./database', async () =>
  (await import('@/test/database')).mockDatabase()
);
const sendInvitationEmail = vi.hoisted(() => vi.fn(async () => undefined));
vi.mock('./email', () => ({ sendInvitationEmail }));

const { default: db } = await import('./database');
const { seedTeam, seedUser } = await import('@/test/seed');
const {
  acceptInvitation,
  declineInvitation,
  getInvitationByToken,
  getPendingInvitation,
  getPendingInvitationsForEmail,
  inviteToTeam,
  revokeInvitation
} = await import('./invitations');

const PAST = new Date('2020-01-01T00:00:00Z');
const NOT_FOUND = { ok: false, reason: 'Invitation not found' };

async function invited(email: string, dateExpires?: Date) {
  const inviter = await seedUser({ firstName: 'Alice', lastName: 'Smith' });
  const team = await seedTeam({ owner: inviter.id });
  const invitation = await inviteToTeam({
    teamId: team.id,
    teamName: team.name,
    email,
    role: 'developer',
    invitedById: inviter.id,
    inviterName: 'Alice'
  });
  if (dateExpires) {
    await db
      .update(schema.invitations)
      .set({ dateExpires })
      .where(eq(schema.invitations.id, invitation.id));
  }
  return { team, invitation };
}

const membersOf = (team: string) =>
  db
    .select({ user: schema.teamMembers.user, role: schema.teamMembers.role })
    .from(schema.teamMembers)
    .where(eq(schema.teamMembers.team, team));

beforeEach(() => sendInvitationEmail.mockClear());

describe('inviting someone', () => {
  test('emails them the link, good for a week', async () => {
    const before = Date.now();
    const { team, invitation } = await invited('new@example.com');
    expect(sendInvitationEmail).toHaveBeenCalledWith({
      email: 'new@example.com',
      teamName: team.name,
      inviterName: 'Alice',
      role: 'developer',
      token: invitation.token
    });
    const days = (invitation.dateExpires.getTime() - before) / 86_400_000;
    expect(days).toBeCloseTo(7, 1);
  });

  test('is found by team, address and token until it expires', async () => {
    const email = 'pending@example.com';
    const { team, invitation } = await invited(email);
    const lapsed = await invited(email, PAST);

    expect((await getPendingInvitation(team.id, email))?.id).toBe(
      invitation.id
    );
    expect(await getPendingInvitation(lapsed.team.id, email)).toBeNull();
    expect(await getPendingInvitation(team.id, 'x@example.com')).toBeNull();
    expect(await getPendingInvitationsForEmail(email)).toMatchObject([
      { id: invitation.id, team: { slug: team.slug, name: team.name } }
    ]);
    expect(await getInvitationByToken(invitation.token)).toMatchObject({
      id: invitation.id,
      teamName: team.name,
      teamSlug: team.slug,
      inviterName: 'Alice Smith'
    });
    expect(await getInvitationByToken('no-such-token')).toBeNull();
  });
});

describe('accepting', () => {
  test('joins the team in the role offered, and uses the invitation up', async () => {
    const user = await seedUser({ email: 'joiner@example.com' });
    // Addresses are compared whatever their case.
    const { team, invitation } = await invited('Joiner@Example.com');

    expect(
      await acceptInvitation(invitation.token, user.id, user.email)
    ).toEqual({ ok: true });
    expect(await membersOf(team.id)).toEqual([
      { user: user.id, role: 'developer' }
    ]);
    expect(
      await acceptInvitation(invitation.token, user.id, user.email)
    ).toEqual(NOT_FOUND);
  });

  test("refuses, and clears, one that's expired", async () => {
    const user = await seedUser();
    const { team, invitation } = await invited(user.email, PAST);
    expect(
      await acceptInvitation(invitation.token, user.id, user.email)
    ).toEqual({ ok: false, reason: 'Invitation has expired' });
    expect(await membersOf(team.id)).toEqual([]);
    expect(await getInvitationByToken(invitation.token)).toBeNull();
  });

  test("won't let one person take another's", async () => {
    const user = await seedUser();
    const { team, invitation } = await invited('someone-else@example.com');
    expect(
      await acceptInvitation(invitation.token, user.id, user.email)
    ).toEqual(NOT_FOUND);
    expect(await membersOf(team.id)).toEqual([]);
    expect(await getInvitationByToken(invitation.token)).not.toBeNull();
  });
});

describe('declining and revoking', () => {
  test('only the person invited can decline', async () => {
    const { invitation } = await invited('decliner@example.com');
    expect(
      await declineInvitation(invitation.token, 'other@example.com')
    ).toEqual(NOT_FOUND);
    expect(await getInvitationByToken(invitation.token)).not.toBeNull();

    expect(
      await declineInvitation(invitation.token, 'decliner@example.com')
    ).toEqual({ ok: true });
    expect(await getInvitationByToken(invitation.token)).toBeNull();
    expect(
      await declineInvitation(invitation.token, 'decliner@example.com')
    ).toEqual(NOT_FOUND);
  });

  test('only the team that sent it can revoke', async () => {
    const { team, invitation } = await invited('revoked@example.com');
    await revokeInvitation(invitation.id, (await seedTeam()).id);
    expect(await getInvitationByToken(invitation.token)).not.toBeNull();
    await revokeInvitation(invitation.id, team.id);
    expect(await getInvitationByToken(invitation.token)).toBeNull();
  });
});
