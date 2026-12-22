import { and, eq } from 'drizzle-orm';
import type { NextFunction, Request, Response } from 'express';
import { allowedReportRetention, usageRecords } from 'db';

import buildSuccessResponse from '@/utils/buildSuccessResponse';
import db from '@/services/database';
import { getEntitlements } from '@/services/entitlements';
import { countPortalsForTeam } from '@/services/portals';
import { countProjectsForTeam } from '@/services/projects';
import { countMembersForTeam } from '@/services/teams';
import { teamUsagePeriod } from '@/services/usagePeriod';

// Null is unlimited. Usage is counted as enforcement counts it, so the
// dashboard agrees with refusals.
export async function getEntitlementsController(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const teamId = req.recountTeam!.id;
    const entitlements = await getEntitlements(teamId);
    const month = teamUsagePeriod(entitlements);
    const [[usage], projects, members, portals] = await Promise.all([
      db
        .select({ spansIngested: usageRecords.spansIngested })
        .from(usageRecords)
        .where(
          and(
            eq(usageRecords.team, teamId),
            eq(usageRecords.periodStart, month.start)
          )
        )
        .limit(1),
      countProjectsForTeam(teamId),
      countMembersForTeam(teamId),
      countPortalsForTeam(teamId)
    ]);
    res.json(
      buildSuccessResponse({
        features: entitlements.features,
        monthlySpanQuota: entitlements.monthlySpanQuota,
        maxRetentionDays: entitlements.maxRetentionDays,
        maxProjects: entitlements.maxProjects,
        maxMembers: entitlements.maxMembers,
        maxPortals: entitlements.maxPortals,
        // Shortest first.
        reportRetention: allowedReportRetention(entitlements),
        usage: {
          periodStart: month.start,
          periodEnd: month.end,
          spansIngested: usage?.spansIngested ?? 0,
          projects,
          members,
          portals
        }
      })
    );
  } catch (err) {
    next(err);
  }
}
