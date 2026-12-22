// Shape of the portal landing page (api/src/controllers/portalHome.ts).
export type PortalOverviewProject = {
  slug: string;
  label: string;
  description: string | null;
  timezone: string;
  // In the project's timezone.
  today: string;
  // Last 14 days, today last; quiet days omitted.
  days: {
    date: string;
    total: number;
    errorCount: number;
    warnCount: number;
    p50DurationMs: number | null;
  }[];
  // Worst first.
  issues: {
    name: string;
    environment: string | null;
    topReason: string | null;
    errorCount: number;
    warnCount: number;
    p50DurationMs: number | null;
  }[];
  reports: {
    id: string;
    templateName: string;
    periodStart: string;
    periodEnd: string;
    dateCreated: string;
    final: boolean;
  }[];
};

export type PortalOverview = { projects: PortalOverviewProject[] };

// Today's counts, for the portal sidebar.
export type PortalStatus = {
  projects: {
    slug: string;
    total: number;
    errorCount: number;
    warnCount: number;
  }[];
};
