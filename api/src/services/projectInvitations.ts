import { randomBytes } from 'crypto';
import { and, eq, gt, type InferSelectModel } from 'drizzle-orm';
import {
  portalInvitations as projectInvitations,
  portalMembers as projectMembers
} from 'db';

// Portal invitations. Named for projects for historical reasons; routes and
// emails still are.

import type { PortalBrandingShape } from '@/utils/branding';
import db, { isForeignKeyViolation } from './database';

const EXPIRY_DAYS = 7;

function generateToken(): string {
  return randomBytes(32).toString('hex');
}

function expiryDate(): Date {
  const d = new Date();
  d.setDate(d.getDate() + EXPIRY_DAYS);
  return d;
}

export async function createProjectInvitation({
  email,
  invitedById,
  portalId
}: {
  email: string;
  invitedById: string;
  portalId: string;
}): Promise<InferSelectModel<typeof projectInvitations>> {
  // Re-inviting replaces the old invitation with a new link and a new week.
  const fresh = {
    token: generateToken(),
    invitedBy: invitedById,
    dateCreated: new Date(),
    dateExpires: expiryDate()
  };
  const [invitation] = await db
    .insert(projectInvitations)
    .values({ ...fresh, email, portal: portalId })
    .onConflictDoUpdate({
      target: [projectInvitations.portal, projectInvitations.email],
      set: fresh
    })
    .returning();
  return invitation;
}

export async function getProjectInvitations(
  portalId: string
): Promise<
  (InferSelectModel<typeof projectInvitations> & { inviterName: string })[]
> {
  const rows = await db.query.portalInvitations.findMany({
    where: and(
      eq(projectInvitations.portal, portalId),
      gt(projectInvitations.dateExpires, new Date())
    ),
    with: { invitedBy: { columns: { firstName: true, lastName: true } } },
    orderBy: projectInvitations.dateCreated
  });

  return rows.map((r) => ({
    ...r,
    inviterName: `${r.invitedBy.firstName} ${r.invitedBy.lastName}`
  }));
}

export async function getProjectInvitationByToken(token: string): Promise<
  | (InferSelectModel<typeof projectInvitations> & {
      teamSlug: string;
      inviterName: string;
      portalName: string;
      portalSlug: string;
      portalDescription: string | null;
      portalBranding: PortalBrandingShape;
    })
  | null
> {
  const [row] = await db.query.portalInvitations.findMany({
    where: eq(projectInvitations.token, token),
    with: {
      invitedBy: { columns: { firstName: true, lastName: true } },
      portal: {
        columns: {
          id: true,
          name: true,
          slug: true,
          description: true,
          branding: true
        },
        with: { team: { columns: { slug: true } } }
      }
    },
    limit: 1
  });

  if (!row) {
    return null;
  }

  const rawBranding = (row.portal.branding ?? {}) as PortalBrandingShape;

  return {
    ...row,
    teamSlug: row.portal.team.slug,
    inviterName: `${row.invitedBy.firstName} ${row.invitedBy.lastName}`,
    portal: row.portal.id,
    portalName: row.portal.name,
    portalSlug: row.portal.slug,
    portalDescription: row.portal.description,
    portalBranding: {
      logo: rawBranding.logo ?? null,
      background: rawBranding.background ?? null,
      card: rawBranding.card ?? null,
      accent: rawBranding.accent ?? null
    }
  };
}

export async function acceptProjectInvitation(
  invitation: InferSelectModel<typeof projectInvitations>,
  userId: string,
  userEmail: string
): Promise<{ ok: true } | { ok: false; reason: string }> {
  if (invitation.dateExpires < new Date()) {
    await db
      .delete(projectInvitations)
      .where(eq(projectInvitations.id, invitation.id));
    return { ok: false, reason: 'Invitation has expired' };
  }
  if (invitation.email.toLowerCase() !== userEmail.toLowerCase()) {
    return { ok: false, reason: 'Invitation not found' };
  }

  try {
    await db.transaction(async (tx) => {
      await tx
        .insert(projectMembers)
        .values({ user: userId, portal: invitation.portal })
        .onConflictDoNothing();

      await tx
        .delete(projectInvitations)
        .where(eq(projectInvitations.id, invitation.id));
    });
  } catch (err) {
    // Portal deleted during acceptance.
    if (isForeignKeyViolation(err)) {
      return { ok: false, reason: 'This portal no longer exists' };
    }
    throw err;
  }

  return { ok: true };
}

export async function declineProjectInvitation(
  token: string,
  userEmail: string
): Promise<{ ok: true } | { ok: false; reason: string }> {
  const invitation = await db.query.portalInvitations.findFirst({
    where: eq(projectInvitations.token, token)
  });

  if (!invitation) {
    return { ok: false, reason: 'Invitation not found' };
  }
  if (invitation.email.toLowerCase() !== userEmail.toLowerCase()) {
    return { ok: false, reason: 'Invitation not found' };
  }

  await db
    .delete(projectInvitations)
    .where(eq(projectInvitations.id, invitation.id));

  return { ok: true };
}

export async function revokeProjectInvitation(
  invitationId: string,
  portalId: string
): Promise<void> {
  await db
    .delete(projectInvitations)
    .where(
      and(
        eq(projectInvitations.id, invitationId),
        eq(projectInvitations.portal, portalId)
      )
    );
}
