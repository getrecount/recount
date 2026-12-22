import { randomBytes } from 'crypto';
import { and, eq, gt, type InferSelectModel } from 'drizzle-orm';
import { invitations, teamMembers } from 'db';

import db from './database';
import { sendInvitationEmail } from './email';

const EXPIRY_DAYS = 7;

function generateToken(): string {
  return randomBytes(32).toString('hex');
}

function expiryDate(): Date {
  const d = new Date();
  d.setDate(d.getDate() + EXPIRY_DAYS);
  return d;
}

export async function getPendingInvitation(
  teamId: string,
  email: string
): Promise<InferSelectModel<typeof invitations> | null> {
  const [row] = await db
    .select()
    .from(invitations)
    .where(
      and(
        eq(invitations.team, teamId),
        eq(invitations.email, email),
        gt(invitations.dateExpires, new Date())
      )
    )
    .limit(1);
  return row ?? null;
}

export async function getPendingInvitationsForEmail(email: string) {
  return db.query.invitations.findMany({
    where: and(
      eq(invitations.email, email),
      gt(invitations.dateExpires, new Date())
    ),
    with: {
      team: { columns: { id: true, name: true, slug: true } }
    }
  });
}

export async function inviteToTeam({
  teamId,
  teamName,
  email,
  role,
  invitedById,
  inviterName
}: {
  teamId: string;
  teamName: string;
  email: string;
  role: InferSelectModel<typeof invitations>['role'];
  invitedById: string;
  inviterName: string;
}): Promise<InferSelectModel<typeof invitations>> {
  const [invitation] = await db
    .insert(invitations)
    .values({
      team: teamId,
      email,
      role,
      token: generateToken(),
      invitedBy: invitedById,
      dateExpires: expiryDate()
    })
    .returning();

  await sendInvitationEmail({
    email,
    teamName,
    inviterName,
    role,
    token: invitation.token
  });

  return invitation;
}

export async function getInvitationByToken(token: string): Promise<
  | (InferSelectModel<typeof invitations> & {
      teamName: string;
      teamSlug: string;
      inviterName: string;
    })
  | null
> {
  const [row] = await db.query.invitations.findMany({
    where: eq(invitations.token, token),
    with: {
      team: { columns: { name: true, slug: true } },
      invitedBy: { columns: { firstName: true, lastName: true } }
    },
    limit: 1
  });

  if (!row) {
    return null;
  }

  return {
    ...row,
    teamName: row.team.name,
    teamSlug: row.team.slug,
    inviterName: `${row.invitedBy.firstName} ${row.invitedBy.lastName}`
  };
}

export async function acceptInvitation(
  token: string,
  userId: string,
  userEmail: string
): Promise<{ ok: true } | { ok: false; reason: string }> {
  const invitation = await db.query.invitations.findFirst({
    where: eq(invitations.token, token)
  });

  if (!invitation) {
    return { ok: false, reason: 'Invitation not found' };
  }
  if (invitation.dateExpires < new Date()) {
    await db.delete(invitations).where(eq(invitations.id, invitation.id));
    return { ok: false, reason: 'Invitation has expired' };
  }
  if (invitation.email.toLowerCase() !== userEmail.toLowerCase()) {
    return { ok: false, reason: 'Invitation not found' };
  }

  await db.transaction(async (tx) => {
    await tx
      .insert(teamMembers)
      .values({ team: invitation.team, user: userId, role: invitation.role })
      .onConflictDoNothing();

    await tx.delete(invitations).where(eq(invitations.id, invitation.id));
  });

  return { ok: true };
}

export async function declineInvitation(
  token: string,
  userEmail: string
): Promise<{ ok: true } | { ok: false; reason: string }> {
  const invitation = await db.query.invitations.findFirst({
    where: eq(invitations.token, token)
  });

  if (!invitation) {
    return { ok: false, reason: 'Invitation not found' };
  }
  if (invitation.email.toLowerCase() !== userEmail.toLowerCase()) {
    return { ok: false, reason: 'Invitation not found' };
  }

  await db.delete(invitations).where(eq(invitations.id, invitation.id));

  return { ok: true };
}

export async function revokeInvitation(
  invitationId: string,
  teamId: string
): Promise<void> {
  await db
    .delete(invitations)
    .where(and(eq(invitations.id, invitationId), eq(invitations.team, teamId)));
}
