import z from 'zod';
import { getTeamEntitlements } from 'db';
import type { NextFunction, Request, Response } from 'express';

import ApiError from '@/ApiError';
import type { getSessionUser } from '@/services/session';
import { getProjectForUser } from '@/services/projects';
import {
  getPortalMemberForUser,
  toPortalProjectMember
} from '@/services/portalMembers';
import { getTeamPortalBySlug } from '@/services/portals';
import { getTeamForUser } from '@/services/teams';
import db from '@/services/database';

type DbClient = { select: typeof db.select };

type LoadProjectAccessDeps = {
  getSessionUser: typeof getSessionUser;
  getProjectForUser: typeof getProjectForUser;
  getPortalMemberForUser: typeof getPortalMemberForUser;
  getTeamForUser: typeof getTeamForUser;
  getTeamPortalBySlug: typeof getTeamPortalBySlug;
  db: DbClient;
};

// Team routes name the project directly; portal routes name the portal and
// one of its projects, so members only ever reach a project through the
// portal's link to it.
const paramsSchema = z.union([
  z.object({
    teamSlug: z.string(),
    portalSlug: z.string(),
    portalProjectSlug: z.string()
  }),
  z.object({ teamSlug: z.string(), projectSlug: z.string() })
]);

const portalParamsSchema = z.object({
  teamSlug: z.string(),
  portalSlug: z.string()
});

async function checkPortalsEnabled(teamId: string, dbClient: DbClient) {
  const { features } = await getTeamEntitlements(dbClient, teamId);
  if (!features.portals) {
    // Seen by portal members, so it doesn't say why.
    throw new ApiError('Forbidden', "This portal isn't available right now");
  }
}

// A portal member, or a team member previewing it. Anyone else gets the same
// 404 as a missing portal, so slugs can't be probed.
async function resolvePortal(
  req: Request,
  deps: LoadProjectAccessDeps,
  teamSlug: string,
  portalSlug: string
) {
  const user = req.recountUser!;
  const found = await deps.getTeamPortalBySlug(teamSlug, portalSlug);
  if (!found) {
    throw new ApiError('NotFound', 'Portal not found');
  }

  const [teamResult, member] = await Promise.all([
    deps.getTeamForUser(teamSlug, user.id),
    deps.getPortalMemberForUser(found.portal.id, user.id)
  ]);

  // Some portal actions are restricted to real team members, so record it
  // regardless of preview.
  if (teamResult) {
    req.recountTeamRole = teamResult.role;
  }

  if (member) {
    await checkPortalsEnabled(found.team.id, deps.db);
  } else if (teamResult) {
    // A preview behaves exactly like a member's view. Not a security
    // boundary: they already have full access via the app domain.
    req.recountPortalPreview = true;
  } else {
    throw new ApiError('NotFound', 'Portal not found');
  }

  req.recountTeam = found.team;
  req.recountPortal = found.portal;
  req.recountPortalProjects = found.projects;
  return { ...found, member };
}

export function createLoadProjectAccessMiddleware(deps: LoadProjectAccessDeps) {
  return async function loadProjectAccess(
    req: Request,
    _res: Response,
    next: NextFunction
  ) {
    try {
      const user = await deps.getSessionUser(req);
      if (!user) {
        throw new ApiError('Unauthorized', 'Unauthorized');
      }
      req.recountUser = user;

      const params = paramsSchema.parse(req.params);
      const { teamSlug } = params;

      if (!('portalSlug' in params)) {
        const teamResult = await deps.getProjectForUser(
          teamSlug,
          params.projectSlug,
          user.id
        );
        if (!teamResult) {
          throw new ApiError('NotFound', 'Project not found');
        }
        req.recountTeam = teamResult.team;
        req.recountTeamRole = teamResult.role;
        req.recountProject = teamResult.project;
        return next();
      }

      // Seen through the portal's link: its filter and shared workflows.
      const { member, projects, projectRows } = await resolvePortal(
        req,
        deps,
        teamSlug,
        params.portalSlug
      );
      const link = projects.find((p) => p.slug === params.portalProjectSlug);
      const project = link && projectRows.get(link.project);
      if (!link || !project) {
        throw new ApiError('NotFound', 'Portal not found');
      }
      req.recountProject = project;
      req.recountProjectMember = toPortalProjectMember(
        member ?? { id: link.id },
        link
      );
      return next();
    } catch (err) {
      next(err);
    }
  };
}

// The portal as a whole (branding, project list) rather than one project.
export function createLoadPortalAccessMiddleware(deps: LoadProjectAccessDeps) {
  return async function loadPortalAccess(
    req: Request,
    _res: Response,
    next: NextFunction
  ) {
    try {
      const user = await deps.getSessionUser(req);
      if (!user) {
        throw new ApiError('Unauthorized', 'Unauthorized');
      }
      req.recountUser = user;
      const { teamSlug, portalSlug } = portalParamsSchema.parse(req.params);
      await resolvePortal(req, deps, teamSlug, portalSlug);
      next();
    } catch (err) {
      next(err);
    }
  };
}

const deps: LoadProjectAccessDeps = {
  // Lazy-loaded: the session service pulls in sign-in and email, which these
  // tests don't set up.
  getSessionUser: async (req) => {
    const { getSessionUser } = await import('@/services/session');
    return getSessionUser(req);
  },
  getProjectForUser,
  getPortalMemberForUser,
  getTeamForUser,
  getTeamPortalBySlug,
  db
};

export const loadPortalAccess = createLoadPortalAccessMiddleware(deps);

export default createLoadProjectAccessMiddleware(deps);
