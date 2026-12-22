import z from 'zod';
import type { NextFunction, Request, Response } from 'express';

import ApiError from '@/ApiError';
import buildSuccessResponse from '@/utils/buildSuccessResponse';
import {
  getPortalMembers,
  deletePortalMember,
  getPortalMembershipsForUser
} from '@/services/portalMembers';
import { getPortal } from '@/services/portals';
import { assertManager } from '@/middleware/requireManager';

const portalParamsSchema = z.object({ portalId: z.uuid() });
const memberParamsSchema = portalParamsSchema.extend({ memberId: z.uuid() });

export async function teamPortalFromParams(req: Request) {
  const { portalId } = portalParamsSchema.parse(req.params);
  const portal = await getPortal(portalId, req.recountTeam!.id);
  if (!portal) {
    throw new ApiError('NotFound', 'Portal not found');
  }
  return portal;
}

export async function listPortalMembersController(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    assertManager(req, 'manage portal users');
    const portal = await teamPortalFromParams(req);
    res.json(buildSuccessResponse(await getPortalMembers(portal.id)));
  } catch (err) {
    next(err);
  }
}

export async function deletePortalMemberController(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    assertManager(req, 'manage portal users');
    const portal = await teamPortalFromParams(req);
    const { memberId } = memberParamsSchema.parse(req.params);
    await deletePortalMember(memberId, portal.id);
    res.json(buildSuccessResponse(null));
  } catch (err) {
    next(err);
  }
}

export async function getMyProjectMembershipsController(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const memberships = await getPortalMembershipsForUser(req.recountUser!.id);
    res.json(buildSuccessResponse(memberships));
  } catch (err) {
    next(err);
  }
}
