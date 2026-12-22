import type { NextFunction, Request, Response } from 'express';

import buildSuccessResponse from '@/utils/buildSuccessResponse';
import { buildPortalBrandingResponse } from '@/utils/branding';
import { getEntitlements } from '@/services/entitlements';
import { latestPortalReports } from '@/services/reports';
import {
  getTraceDailyStats,
  getTraceGroups,
  shiftDate
} from '@/services/traceGroups';
import { portalUserOfLink as portalUserOf } from '@/services/portalMembers';
import { localDate } from 'reports';

// Never expose the project's own name or slug, which may reveal more than
// the team intends.
function portalProjectsOf(req: Request) {
  return req.recountPortalProjects!.map((p) => ({
    slug: p.slug,
    label: p.label,
    description: p.description
  }));
}

// Behind loadPortalAccess, so it's also the portal-wide access check.
export async function getPortalBrandingController(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    res.json(
      buildSuccessResponse({
        ...buildPortalBrandingResponse(
          req.recountPortal!,
          req.recountTeam!.slug
        ),
        projects: portalProjectsOf(req)
      })
    );
  } catch (err) {
    next(err);
  }
}

// Named by the portal's label, never the project's own name or slug.
export function getPortalProjectController(req: Request, res: Response) {
  const project = req.recountProject!;
  const link = req.recountPortalProjects!.find(
    (p) => p.id === req.recountProjectMember!.portal
  )!;
  res.json(
    buildSuccessResponse({
      id: project.id,
      team: project.team,
      slug: link.slug,
      name: link.label,
      timezone: project.timezone,
      dateCreated: project.dateCreated,
      dateUpdated: project.dateUpdated
    })
  );
}

const OVERVIEW_DAYS = 14;
const OVERVIEW_REPORTS = 5;
// Each project is a few aggregate queries, and a portal can show many.
const CONCURRENCY = 4;

const todayIn = (timezone: string) => localDate(new Date(), timezone);

// Results in input order.
export async function mapLimit<T, R>(
  items: T[],
  limit: number,
  fn: (item: T) => Promise<R>
): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let next = 0;
  async function worker() {
    while (next < items.length) {
      const i = next++;
      results[i] = await fn(items[i]);
    }
  }
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, worker)
  );
  return results;
}

// Today's status per project, for the tab status dots. Read from rollups.
export async function getPortalStatusController(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const projects = await mapLimit(
      req.recountPortalProjects!,
      CONCURRENCY,
      async (link) => {
        const today = todayIn(link.projectTimezone);
        const [day] = await getTraceDailyStats(link.project, {
          from: today,
          to: today,
          timezone: link.projectTimezone,
          portalUser: portalUserOf(link)
        });
        return {
          slug: link.slug,
          total: day?.total ?? 0,
          errorCount: day?.errorCount ?? 0,
          warnCount: day?.warnCount ?? 0
        };
      }
    );
    res.json(buildSuccessResponse({ projects }));
  } catch (err) {
    next(err);
  }
}

// Landing page for multi-project portals. Each project is read through the
// portal's filter, in its own timezone.
export async function getPortalOverviewController(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const { features } = await getEntitlements(req.recountTeam!.id);
    const projects = await mapLimit(
      req.recountPortalProjects!,
      CONCURRENCY,
      async (link) => {
        const timezone = link.projectTimezone;
        const today = todayIn(timezone);
        const portalUser = portalUserOf(link);
        const [days, groups, reports] = await Promise.all([
          getTraceDailyStats(link.project, {
            from: shiftDate(today, -(OVERVIEW_DAYS - 1)),
            to: today,
            timezone,
            portalUser
          }),
          getTraceGroups(link.project, {
            from: today,
            to: today,
            timezone,
            portalUser
          }),
          features.reports
            ? latestPortalReports(link.project, link.id, OVERVIEW_REPORTS)
            : Promise.resolve([])
        ]);
        return {
          slug: link.slug,
          label: link.label,
          description: link.description,
          timezone,
          today,
          days: days.map((d) => ({
            date: d.date,
            total: d.total,
            errorCount: d.errorCount,
            warnCount: d.warnCount,
            p50DurationMs: d.p50DurationMs
          })),
          // Worst first.
          issues: groups
            .filter((g) => g.errorCount > 0 || g.warnCount > 0)
            .sort(
              (a, b) => b.errorCount - a.errorCount || b.warnCount - a.warnCount
            )
            .map((g) => ({
              name: g.name,
              environment: g.environment,
              topReason: g.topReason,
              errorCount: g.errorCount,
              warnCount: g.warnCount,
              p50DurationMs: g.p50DurationMs
            })),
          reports
        };
      }
    );
    res.json(buildSuccessResponse({ projects }));
  } catch (err) {
    next(err);
  }
}
