import z from 'zod';
import type { NextFunction, Request, Response } from 'express';

import ApiError from '@/ApiError';
import buildSuccessResponse from '@/utils/buildSuccessResponse';
import {
  getPendingInvitationsForEmail,
  getInvitationByToken,
  acceptInvitation,
  declineInvitation
} from '@/services/invitations';

export async function listForUserController(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const invitations = await getPendingInvitationsForEmail(
      req.recountUser!.email
    );
    res.json(buildSuccessResponse(invitations));
  } catch (err) {
    next(err);
  }
}

export async function getByTokenController(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const { token } = z.object({ token: z.string() }).parse(req.params);
    const invitation = await getInvitationByToken(token);
    if (!invitation) {
      throw new ApiError('NotFound', 'Invitation not found');
    }
    res.json(buildSuccessResponse(invitation));
  } catch (err) {
    next(err);
  }
}

export async function acceptController(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const { token } = z.object({ token: z.string() }).parse(req.params);
    const user = req.recountUser!;
    const result = await acceptInvitation(token, user.id, user.email);
    if (!result.ok) {
      throw new ApiError('BadRequest', result.reason);
    }
    res.json(buildSuccessResponse({ accepted: true }));
  } catch (err) {
    next(err);
  }
}

export async function declineController(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const { token } = z.object({ token: z.string() }).parse(req.params);
    const user = req.recountUser!;
    const result = await declineInvitation(token, user.email);
    if (!result.ok) {
      throw new ApiError('BadRequest', result.reason);
    }
    res.json(buildSuccessResponse({ declined: true }));
  } catch (err) {
    next(err);
  }
}
