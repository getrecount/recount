import z from 'zod';
import type { NextFunction, Request, Response } from 'express';

import ApiError from '@/ApiError';
import buildSuccessResponse from '@/utils/buildSuccessResponse';
import {
  createProjectInvitation,
  getProjectInvitations,
  getProjectInvitationByToken,
  acceptProjectInvitation,
  declineProjectInvitation,
  revokeProjectInvitation
} from '@/services/projectInvitations';
import { teamPortalFromParams } from '@/controllers/projectMembers';
import { assertManager } from '@/middleware/requireManager';
import { sendProjectInviteEmail } from '@/services/email';
import { portalHostnameForTeam } from '@/plugins';
import { portalInviteUrl, portalUrl } from '@/utils/portalUrls';

async function teamPortalUrl(teamSlug: string, portalSlug: string) {
  return portalUrl(teamSlug, portalSlug, await portalHostnameForTeam(teamSlug));
}

const createSchema = z.object({ email: z.email() });

const invitationParamsSchema = z.object({ invitationId: z.uuid() });
const tokenParamsSchema = z.object({ token: z.string() });

export async function createProjectInvitationController(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    assertManager(req, 'invite portal users');

    const body = createSchema.parse(req.body);
    const inviter = req.recountUser!;

    if (body.email.toLowerCase() === inviter.email.toLowerCase()) {
      throw new ApiError('BadRequest', 'You cannot invite yourself');
    }

    const portal = await teamPortalFromParams(req);

    const invitation = await createProjectInvitation({
      email: body.email,
      invitedById: inviter.id,
      portalId: portal.id
    });

    await sendProjectInviteEmail({
      email: body.email,
      portalName: portal.name,
      inviterName: `${inviter.firstName} ${inviter.lastName}`,
      inviteUrl: portalInviteUrl(
        await teamPortalUrl(req.recountTeam!.slug, portal.slug),
        invitation.token
      )
    });

    res.status(201).json(
      buildSuccessResponse({
        ...invitation,
        inviterName: `${inviter.firstName} ${inviter.lastName}`
      })
    );
  } catch (err) {
    next(err);
  }
}

export async function listProjectInvitationsController(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    assertManager(req, 'view portal invitations');
    const portal = await teamPortalFromParams(req);
    const invitations = await getProjectInvitations(portal.id);
    res.json(buildSuccessResponse(invitations));
  } catch (err) {
    next(err);
  }
}

export async function revokeProjectInvitationController(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    assertManager(req, 'revoke invitations');
    const portal = await teamPortalFromParams(req);
    const { invitationId } = invitationParamsSchema.parse(req.params);
    await revokeProjectInvitation(invitationId, portal.id);
    res.json(buildSuccessResponse(null));
  } catch (err) {
    next(err);
  }
}

export async function getProjectInvitationByTokenController(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const { token } = tokenParamsSchema.parse(req.params);
    const invitation = await getProjectInvitationByToken(token);
    // Treated as missing: the portal won't send it a sign-in code.
    if (!invitation || invitation.dateExpires <= new Date()) {
      throw new ApiError('NotFound', 'Invitation not found');
    }
    // Opened on the portal's own host; old app links redirect there.
    const inviteUrl = portalInviteUrl(
      await teamPortalUrl(invitation.teamSlug, invitation.portalSlug),
      invitation.token
    );
    res.json(buildSuccessResponse({ ...invitation, inviteUrl }));
  } catch (err) {
    next(err);
  }
}

export async function acceptProjectInvitationController(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const { token } = tokenParamsSchema.parse(req.params);
    const user = req.recountUser!;

    const invitation = await getProjectInvitationByToken(token);
    if (!invitation) {
      throw new ApiError('NotFound', 'Invitation not found');
    }

    // Already a member is fine; the invitation is still consumed.
    const result = await acceptProjectInvitation(
      invitation,
      user.id,
      user.email
    );
    if (!result.ok) {
      throw new ApiError('BadRequest', result.reason);
    }

    const portalUrl = await teamPortalUrl(
      invitation.teamSlug,
      invitation.portalSlug
    );
    res.json(
      buildSuccessResponse({
        teamSlug: invitation.teamSlug,
        portalSlug: invitation.portalSlug,
        portalUrl
      })
    );
  } catch (err) {
    next(err);
  }
}

export async function declineProjectInvitationController(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const { token } = tokenParamsSchema.parse(req.params);
    const user = req.recountUser!;

    const result = await declineProjectInvitation(token, user.email);
    if (!result.ok) {
      throw new ApiError('BadRequest', result.reason);
    }

    res.json(buildSuccessResponse(null));
  } catch (err) {
    next(err);
  }
}
