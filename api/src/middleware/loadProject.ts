import z from 'zod';
import type { NextFunction, Request, Response } from 'express';

import ApiError from '@/ApiError';
import { getProjectForUser } from '@/services/projects';

type GetProjectForUser = typeof getProjectForUser;

export function createLoadProjectMiddleware(
  getProjectForUserFn: GetProjectForUser
) {
  return async function loadProject(
    req: Request,
    _res: Response,
    next: NextFunction
  ) {
    try {
      if (!req.recountUser) {
        throw new ApiError('Unauthorized', 'Unauthorized');
      }
      const { teamSlug, projectSlug } = z
        .object({ teamSlug: z.string(), projectSlug: z.string() })
        .parse(req.params);

      const result = await getProjectForUserFn(
        teamSlug,
        projectSlug,
        req.recountUser.id
      );
      if (!result) {
        throw new ApiError('NotFound', 'Project not found');
      }

      req.recountTeam = result.team;
      req.recountTeamRole = result.role;
      req.recountProject = result.project;
      next();
    } catch (err) {
      next(err);
    }
  };
}

export default createLoadProjectMiddleware(getProjectForUser);
