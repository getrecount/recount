import { linkOptions, type LinkOptions } from '@tanstack/react-router';
import {
  BarChart2,
  Building2,
  ChartNoAxesGantt,
  CircleAlert,
  DoorOpen,
  FileText,
  FlaskConical,
  LayoutGrid,
  Rows3,
  Settings,
  TriangleAlert,
  Users,
  type LucideIcon
} from 'lucide-react';

import { useTeam } from '@/contexts/TeamContext';
import { useTeamFeatures } from './useTeamQueries';

export type NavPage = {
  key: string;
  name: string;
  icon: LucideIcon;
  tip?: string;
  link: LinkOptions;
  // Set when the team lacks the feature: shown dimmed, not a link.
  unavailableTip?: string;
  // Grouped apart from everyday pages.
  admin?: boolean;
};

export function useTeamPages(teamId: string): NavPage[] {
  const { myRole } = useTeam();
  const features = useTeamFeatures();
  const admin = myRole === 'owner' || myRole === 'admin';
  const pages: NavPage[] = [
    {
      key: 'projects',
      name: 'Projects',
      icon: LayoutGrid,
      link: linkOptions({
        to: '/$teamId',
        params: { teamId },
        activeOptions: { exact: true }
      })
    },
    {
      key: 'members',
      name: 'Members',
      icon: Users,
      link: linkOptions({ to: '/$teamId/-/users', params: { teamId } })
    }
  ];
  if (admin) {
    pages.push(
      {
        key: 'portals',
        name: 'Portals',
        icon: DoorOpen,
        tip: 'Share your projects with clients, through portals of their own',
        link: linkOptions({ to: '/$teamId/-/portals', params: { teamId } }),
        // Unlocked while entitlements load, so it never flashes locked.
        unavailableTip:
          features?.portals === false
            ? "Your team doesn't have client portals"
            : undefined
      },
      {
        key: 'team-settings',
        name: 'Settings',
        icon: Building2,
        tip: 'Team settings',
        link: linkOptions({ to: '/$teamId/-/management', params: { teamId } })
      }
    );
  }
  return pages;
}

// While the role loads (`pending`), only pages everyone can open are listed.
export function useProjectPages(
  teamId: string,
  projectSlug: string | undefined
): { pages: NavPage[]; pending: boolean } {
  const { myRole, myRoleLoading } = useTeam();
  const features = useTeamFeatures();
  if (!projectSlug) {
    return { pages: [], pending: false };
  }
  const params = { teamId, projectSlug };
  const pages: NavPage[] = [
    {
      key: 'traces',
      name: 'Traces',
      icon: ChartNoAxesGantt,
      link: linkOptions({
        to: '/$teamId/$projectSlug/traces',
        params,
        search: { page: 1 },
        // Exact so the sandbox doesn't match; ignore search filters.
        activeOptions: { exact: true, includeSearch: false }
      })
    },
    {
      key: 'sandbox',
      name: 'Sandbox',
      icon: FlaskConical,
      tip: 'Test traces without consuming usage quota',
      link: linkOptions({
        to: '/$teamId/$projectSlug/traces/sandbox',
        params,
        search: { page: 1 }
      })
    }
  ];
  if (myRoleLoading || !myRole) {
    return { pages, pending: myRoleLoading };
  }

  pages.push(
    {
      key: 'issues',
      name: 'Issues',
      icon: CircleAlert,
      tip: 'Errors and warnings from your traces, to resolve or mute',
      link: linkOptions({ to: '/$teamId/$projectSlug/issues', params })
    },
    {
      key: 'summaries',
      name: 'Summaries',
      icon: BarChart2,
      tip: 'Daily rollups of trace activity and alarm state',
      link: linkOptions({ to: '/$teamId/$projectSlug/summaries', params })
    },
    // Unlocked while entitlements load.
    {
      key: 'records',
      name: 'Records',
      icon: Rows3,
      tip: 'Values kept from every trace, searchable and exportable after it expires',
      link: linkOptions({ to: '/$teamId/$projectSlug/records', params }),
      unavailableTip:
        features?.auditRecords === false
          ? "Your team doesn't have records"
          : undefined
    },
    {
      key: 'reports',
      name: 'Reports',
      icon: FileText,
      tip: 'Periodic reports on how the project is running',
      link: linkOptions({ to: '/$teamId/$projectSlug/reports', params }),
      unavailableTip:
        features?.reports === false
          ? "Your team doesn't have reports"
          : undefined
    }
  );
  // Not for members, who can't act on either.
  if (myRole !== 'member') {
    pages.push(
      {
        key: 'ingest-failures',
        name: 'Ingest failures',
        icon: TriangleAlert,
        tip: 'Spans that failed to be recorded',
        link: linkOptions({
          to: '/$teamId/$projectSlug/ingest-failures',
          params
        }),
        admin: true
      },
      {
        key: 'project-settings',
        name: 'Settings',
        icon: Settings,
        link: linkOptions({ to: '/$teamId/$projectSlug/settings', params }),
        admin: true
      }
    );
  }
  return { pages, pending: false };
}
