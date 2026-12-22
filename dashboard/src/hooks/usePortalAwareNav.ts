import { useNavigate, useParams } from '@tanstack/react-router';

import { useResolvedTeamId } from '@/contexts/TeamContext';
import { useRouteSlugs } from '@/contexts/PortalBrandingContext';
import { portalPath } from '@/config';

// Register.router is the app-domain router, so portal-only routes don't
// type-check. Cast useNavigate() to this for those call sites.
export type PortalNavigate = (opts: {
  to: string;
  params?: Record<string, string>;
  search?: Record<string, unknown>;
  replace?: boolean;
}) => void;

type NavTarget = {
  to: string;
  params: Record<string, string>;
  search?: Record<string, unknown>;
};

// Trace pages render under /$teamId/$projectSlug/traces on the app domain,
// /$portalSlug/traces on a portal subdomain and /traces on a portal's own
// domain. These build the target for whichever shape is matched.
export function usePortalAwareNav() {
  const navigate = useNavigate();
  const { teamId: routeTeamId } = useParams({ strict: false }) as {
    teamId?: string;
  };
  const { projectSlug, portalSlug } = useRouteSlugs();
  const teamId = useResolvedTeamId();
  const isPortalRoute = !routeTeamId;
  const inPortal = (path: string) => portalPath(portalSlug!, path);

  function tracesTarget(sandbox: boolean): NavTarget {
    if (isPortalRoute) {
      return { to: inPortal('/traces'), params: {} };
    }
    return {
      to: sandbox
        ? '/$teamId/$projectSlug/traces/sandbox'
        : '/$teamId/$projectSlug/traces',
      params: { teamId: teamId!, projectSlug: projectSlug! }
    };
  }

  function traceDetailTarget(traceId: string, sandbox: boolean): NavTarget {
    if (isPortalRoute) {
      return {
        to: inPortal('/traces/$traceId'),
        params: { traceId }
      };
    }
    return {
      to: sandbox
        ? '/$teamId/$projectSlug/traces/sandbox/$traceId'
        : '/$teamId/$projectSlug/traces/$traceId',
      params: { teamId: teamId!, projectSlug: projectSlug!, traceId }
    };
  }

  // Live traces only. Carries the list's period and filters over so the
  // group's counts match the clicked row.
  function traceGroupTarget(
    name: string,
    environment: string | null,
    {
      range,
      from,
      to,
      filter,
      match,
      status
    }: {
      range?: number;
      from?: string;
      to?: string;
      filter?: string[];
      match?: 'any';
      status?: string;
    } = {}
  ): NavTarget {
    const search = {
      name,
      env: environment ?? undefined,
      range,
      from,
      to,
      filter: filter?.length ? filter : undefined,
      match: filter?.length ? match : undefined,
      status
    };
    if (isPortalRoute) {
      return { to: inPortal('/traces/group'), params: {}, search };
    }
    return {
      to: '/$teamId/$projectSlug/traces/group',
      params: { teamId: teamId!, projectSlug: projectSlug! },
      search
    };
  }

  // Live traces only: sandbox traces expire too quickly to compare.
  function traceCompareTarget(a: string, b: string): NavTarget {
    if (isPortalRoute) {
      return {
        to: inPortal('/traces/compare'),
        params: {},
        search: { a, b }
      };
    }
    return {
      to: '/$teamId/$projectSlug/traces/compare',
      params: { teamId: teamId!, projectSlug: projectSlug! },
      search: { a, b }
    };
  }

  return {
    navigate,
    isPortalRoute,
    tracesTarget,
    traceDetailTarget,
    traceGroupTarget,
    traceCompareTarget
  };
}
