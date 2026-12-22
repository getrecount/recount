import type { NextFunction, Request, Response } from 'express';

import ApiError from '@/ApiError';
import { findPortalByApiKey } from '@/services/portalApiKeys';
import { toPortalProjectMember } from '@/services/portalMembers';
import { requireFeature } from '@/services/entitlements';

type Deps = {
  findPortalByApiKey: typeof findPortalByApiKey;
  requireFeature: typeof requireFeature;
};

// Sets up the request exactly as for a portal member, so every read takes
// the portal's restrictions.
export function createAuthPortalApiKey(deps: Deps) {
  return async function authPortalApiKey(
    req: Request,
    _res: Response,
    next: NextFunction
  ) {
    try {
      const raw = req.headers['x-api-key'];
      if (!raw || typeof raw !== 'string') {
        throw new ApiError('Unauthorized', 'Missing API key');
      }
      const access = await deps.findPortalByApiKey(raw);
      if (!access) {
        throw new ApiError('Unauthorized', 'Invalid API key');
      }
      await deps.requireFeature(access.team.id, 'portals');

      req.recountTeam = access.team;
      req.recountPortal = access.portal;
      req.recountPortalProjects = access.projects;
      req.recountPortalApiKey = access.key;
      req.recountPortalProjectRows = access.projectRows;
      next();
    } catch (err) {
      next(err);
    }
  };
}

export default createAuthPortalApiKey({ findPortalByApiKey, requireFeature });

// Seen through the portal's link, as members see it.
export function loadPortalApiProject(
  req: Request,
  _res: Response,
  next: NextFunction
) {
  const link = req.recountPortalProjects?.find(
    (p) => p.slug === req.params.projectSlug
  );
  const project = link && req.recountPortalProjectRows?.get(link.project);
  if (!link || !project) {
    next(new ApiError('NotFound', 'Project not found'));
    return;
  }
  req.recountProject = project;
  req.recountProjectMember = toPortalProjectMember({ id: link.id }, link);
  next();
}
