import z from 'zod';
import type { NextFunction, Request, Response } from 'express';

import ApiError from '@/ApiError';
import { getTeamForUser } from '@/services/teams';

type GetTeamForUser = typeof getTeamForUser;

export function createLoadTeamMiddleware(getTeamForUserFn: GetTeamForUser) {
  return async function loadTeam(
    req: Request,
    _res: Response,
    next: NextFunction
  ) {
    try {
      if (!req.recountUser) {
        throw new ApiError('Unauthorized', 'Unauthorized');
      }
      const { teamSlug } = z.object({ teamSlug: z.string() }).parse(req.params);

      const result = await getTeamForUserFn(teamSlug, req.recountUser.id);
      if (!result) {
        throw new ApiError('NotFound', 'Team not found');
      }

      req.recountTeam = result.team;
      req.recountTeamRole = result.role;
      next();
    } catch (err) {
      next(err);
    }
  };
}

export default createLoadTeamMiddleware(getTeamForUser);
