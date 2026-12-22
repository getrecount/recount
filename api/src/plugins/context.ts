import { setTeamEntitlements, type Db } from 'db';
import { withAdvisoryLock } from 'platform/postgres';

import ApiError from '@/ApiError';
import authUser from '@/middleware/authUser';
import loadTeam from '@/middleware/loadTeam';
import rateLimit from '@/middleware/rateLimit';
import db, { pool } from '@/services/database';
import logger from '@/services/logger';
import { getEntitlements } from '@/services/entitlements';
import { countPortalMembersForTeam } from '@/services/portalMembers';
import { countPortalsForTeam, withPortalLock } from '@/services/portals';
import { countProjectsForTeam } from '@/services/projects';
import { countMembersForTeam, getOwnerEmail } from '@/services/teams';
import { usagePeriod } from '@/services/usagePeriod';
import buildSuccessResponse from '@/utils/buildSuccessResponse';
import { PORTAL_ROOT_DOMAIN } from '@/utils/portalUrls';
import { getPlugins } from './index';
import type { PluginContext } from './types';

export function createPluginContext(): PluginContext {
  return {
    db: db as unknown as Db,
    logger,
    ApiError,
    dashboardUrl: process.env.DASHBOARD_URL ?? 'http://localhost:5173',
    portalRootDomain: PORTAL_ROOT_DOMAIN,
    middleware: {
      authUser,
      loadTeam,
      rateLimit: (options) => rateLimit(options)
    },
    success: (data) => buildSuccessResponse(data),
    plugins: getPlugins,
    entitlements: {
      get: getEntitlements,
      set: setTeamEntitlements
    },
    usagePeriod,
    teams: {
      ownerEmail: getOwnerEmail,
      countMembers: countMembersForTeam
    },
    projects: {
      count: countProjectsForTeam
    },
    portals: {
      count: (teamId, q) =>
        countPortalsForTeam(
          teamId,
          q as Parameters<typeof countPortalsForTeam>[1]
        ),
      countMembers: (teamId, q) =>
        countPortalMembersForTeam(
          teamId,
          q as Parameters<typeof countPortalMembersForTeam>[1]
        ),
      withLock: (teamId, fn) =>
        withPortalLock(teamId, (tx) => fn(tx as unknown as Db))
    },
    withSessionLock: async (key, fn) =>
      (await withAdvisoryLock(pool, key, fn)) !== 'busy'
  };
}
