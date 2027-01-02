/* eslint-disable react-refresh/only-export-components */
import {
  createRouter,
  createRoute,
  createRootRoute,
  Outlet,
  redirect,
  useNavigate,
  useParams,
  useRouterState
} from '@tanstack/react-router';
import { useEffect } from 'react';
import { RedirectToSignIn, useAuth } from '@/auth';
import { motion } from 'framer-motion';
import { Bot } from 'lucide-react';

import Sidebar from './components/Sidebar';
import TopBar from './components/TopBar';
import { PageTitleSlotProvider } from './contexts/PageTitleSlotContext';
import { SidebarProvider, useSidebar } from './contexts/SidebarContext';
import { PageChromeProvider } from './components/PageHeader';
import { SplashHold, SplashProvider } from './components/SplashScreen';
import NoTeamsPage from '@/pages/NoTeamsPage';
import TeamPage from '@/pages/TeamPage';
import TeamLayout from '@/pages/TeamLayout';
import UsersPage from '@/pages/UsersPage';
import ManagementPage from '@/pages/ManagementPage';
import ProjectPage from './pages/ProjectPage';
import PortalsPage from '@/pages/PortalsPage';
import PortalAccessPage from '@/pages/PortalAccessPage';
import IssuePage from '@/pages/project/IssuePage';
import IssuesPage from '@/pages/project/IssuesPage';
import IngestFailuresPage from '@/pages/project/IngestFailuresPage';
import SummariesPage from '@/pages/project/SummariesPage';
import SettingsPage from '@/pages/project/SettingsPage';
import ReportsPage from '@/pages/project/reports/ReportsPage';
import ReportTemplatePage, {
  validateTemplateSearch
} from '@/pages/project/reports/ReportTemplatePage';
import ReportTemplateVersionPage from '@/pages/project/reports/ReportTemplateVersionPage';
import ReportViewPage from '@/pages/project/reports/ReportViewPage';
import ReportLabelsPage from '@/pages/project/reports/ReportLabelsPage';
import RequireReports from '@/components/reports/RequireReports';
import RequireRecords from '@/components/records/RequireRecords';
import RecordsPage from '@/pages/project/records/RecordsPage';
import RecordPage from '@/pages/project/records/RecordPage';
import RecordSetPage from '@/pages/project/records/RecordSetPage';
import ReportVerifyPage from '@/pages/ReportVerifyPage';
import PortalReportsPage from '@/pages/portal/PortalReportsPage';
import PortalReportViewPage from '@/pages/portal/PortalReportViewPage';
import PortalRecordsPage from '@/pages/portal/PortalRecordsPage';
import PortalRecordPage, {
  validateRecordSearch
} from '@/pages/portal/PortalRecordPage';
import PortalTracesPage from '@/pages/portal/PortalTracesPage';
import PortalSummariesPage from '@/pages/portal/PortalSummariesPage';
import PortalSidebar from '@/components/portal/PortalSidebar';
import PortalMobileNav from '@/components/portal/PortalMobileNav';
import PortalDocumentTitle from '@/components/portal/PortalDocumentTitle';
import type { PortalNavigate } from '@/hooks/usePortalAwareNav';
import { parsePeriodSearch, type PeriodSearch } from '@/utils/traceRange';
import TracesPage from '@/pages/project/TracesPage';
import TraceDetailPage from '@/pages/project/TraceDetailPage';
import TraceGroupPage, {
  validateTraceGroupSearch
} from '@/pages/project/TraceGroupPage';
import TraceComparePage, {
  validateTraceCompareSearch
} from '@/pages/project/TraceComparePage';
import InviteAcceptPage from '@/pages/InviteAcceptPage';
import ProjectInviteAcceptPage from '@/pages/ProjectInviteAcceptPage';
import OAuthConsentPage from '@/pages/OAuthConsentPage';
import SignInPage from '@/pages/SignInPage';
import PortalSignInPage from '@/pages/PortalSignInPage';
import AccountPage from '@/pages/AccountPage';
import { TeamProvider, useTeam } from '@/contexts/TeamContext';
import {
  getPortalHost,
  getPortalTeamSlug,
  portalPath,
  savePortalSignInContext
} from '@/config';
import {
  SidebarNavProvider,
  useProjectName,
  useCurrentPageName
} from '@/contexts/SidebarNavContext';
import { ThemeProvider } from '@/contexts/ThemeContext';
import {
  PortalBrandingProvider,
  usePortalAccessStatus,
  usePortalProjects,
  useRouteSlugs
} from '@/contexts/PortalBrandingContext';
import PortalOverviewPage from '@/pages/portal/PortalOverviewPage';
import PortalInvitePage from '@/pages/portal/PortalInvitePage';
import EmptyState from '@/components/EmptyState';
import { getPlugins } from '@/plugins';

function RootLayout() {
  return (
    <ThemeProvider>
      <Outlet />
    </ThemeProvider>
  );
}

// Plain <a>, not a Link: shared by both route trees, which have no common
// route type. A full navigation to "/" works on either domain.
function RouteNotFoundPage() {
  // Not Recount's name on a portal - it's the team's.
  useEffect(() => {
    document.title = getPortalTeamSlug()
      ? 'Page not found'
      : 'Page not found | Recount';
  }, []);
  return (
    <div className="flex min-h-screen flex-col items-center justify-center gap-3 bg-bg-base px-6 text-center text-text-primary">
      <Bot className="text-text-muted" size={32} strokeWidth={1.5} />
      <p className="text-lg font-medium">
        This isn't the page you're looking for.
      </p>
      {/* A plugin's host has no home page to go back to. */}
      {!getPortalHost() && (
        <a href="/" className="mt-3 text-sm text-accent hover:underline">
          Back to home
        </a>
      )}
    </div>
  );
}

function GuardedLayout() {
  // <RedirectToSignIn> drops $portalSlug, so stash it for PortalSignInPage's
  // branding. Saved on every render so it stays fresh if a session expires.
  const { portalSlug } = useParams({ strict: false }) as {
    portalSlug?: string;
  };
  const { isLoaded, isSignedIn } = useAuth();
  useEffect(() => {
    if (getPortalTeamSlug() && portalSlug) {
      savePortalSignInContext({ portalSlug });
    }
  }, [portalSlug]);

  const content = !isLoaded ? null : isSignedIn ? (
    <Outlet />
  ) : (
    <RedirectToSignIn />
  );

  // No splash on portals: it would flash before the portal's branding loads.
  if (getPortalTeamSlug()) {
    return content;
  }
  return <SplashProvider loading={!isLoaded}>{content}</SplashProvider>;
}

function AnimatedOutlet() {
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  return (
    <motion.div
      key={pathname}
      initial={{ opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.15, ease: 'easeOut' }}
      className="h-full"
    >
      <Outlet />
    </motion.div>
  );
}

const PAGE_LABELS: Record<string, string> = {
  traces: 'Traces',
  compare: 'Compare',
  sandbox: 'Sandbox',
  settings: 'Settings',
  portals: 'Portals',
  // The user's own /-/portals, as against a team's /<team>/-/portals.
  'portal-access': 'Portal access',
  issues: 'Issues',
  'ingest-failures': 'Ingest failures',
  reports: 'Reports',
  labels: 'Report labels',
  records: 'Records',
  users: 'Users',
  management: 'Team settings',
  account: 'Account'
};

function DocumentTitle() {
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const projectName = useProjectName();
  const pageName = useCurrentPageName();

  useEffect(() => {
    const segments = pathname.split('/').filter(Boolean);
    const last =
      segments.length === 2 && segments[0] === '-' && segments[1] === 'portals'
        ? 'portal-access'
        : segments[segments.length - 1];
    const secondToLast = segments[segments.length - 2];

    const isTraceDetail =
      !PAGE_LABELS[last] &&
      (secondToLast === 'traces' || secondToLast === 'sandbox');

    let page: string | null = null;
    if (isTraceDetail) {
      page = pageName ?? 'Trace';
    } else if (PAGE_LABELS[last]) {
      page = PAGE_LABELS[last];
    }

    if (isTraceDetail) {
      document.title = `${page} | Recount`;
    } else if (page && projectName) {
      document.title = `${projectName} ${page} | Recount`;
    } else if (page) {
      document.title = `${page} | Recount`;
    } else {
      document.title = 'Recount';
    }
  }, [pathname, projectName, pageName]);

  return null;
}

// The page scrolls, not the window, so sticky headers stick inside it and
// scrollToTopSelectors can reset it on navigation.
function AppContent() {
  const { collapsed } = useSidebar();
  return (
    <div
      className={`surface-frame h-screen pt-14 text-text-primary light:pb-2 light:pr-2 ${collapsed ? 'pl-14' : 'pl-56'}`}
    >
      <main
        id="app-scroll"
        className="h-full overflow-y-auto overflow-x-clip surface-panel text-text-primary light:rounded-surface light:ring-1 light:ring-panel-edge"
      >
        <AnimatedOutlet />
      </main>
    </div>
  );
}

const portalColumnClass =
  'mx-auto w-full max-w-[100rem] px-4 pt-5 sm:px-8 sm:pt-6';

function usePortalFullBleed(): boolean {
  // A plain string: this route is only on the portal tree, not the registered one.
  const leaf: string | undefined = useRouterState({
    select: (s) => s.matches.at(-1)?.routeId
  });
  return leaf === portalTraceDetailRoute.id;
}

function PortalShell() {
  const fullBleed = usePortalFullBleed();
  return (
    <PageChromeProvider value="portal">
      <div className="portal-type flex min-h-screen bg-bg-base">
        <aside className="sticky top-0 hidden h-dvh w-60 shrink-0 border-r border-border bg-bg-surface lg:block">
          <PortalSidebar />
        </aside>
        <div className="flex min-w-0 flex-1 flex-col">
          <PortalMobileNav />
          <main className={`${fullBleed ? '' : portalColumnClass} flex-1`}>
            <AnimatedOutlet />
          </main>
        </div>
      </div>
    </PageChromeProvider>
  );
}

function AppShell() {
  const { teamId } = useParams({ strict: false });
  const { teams, loading } = useTeam();

  if (loading) {
    return (
      <>
        <DocumentTitle />
        <SplashHold />
      </>
    );
  }

  const isOwnTeam = !teamId || teams.some((t) => t.slug === teamId);

  if (isOwnTeam) {
    return (
      <>
        <DocumentTitle />
        <PageTitleSlotProvider>
          <TopBar />
          <Sidebar />
          <AppContent />
        </PageTitleSlotProvider>
      </>
    );
  }

  // Not one of their teams. Portal users reach portals on the portal domain.
  return (
    <>
      <DocumentTitle />
      <RouteNotFoundPage />
    </>
  );
}

function IndexPage() {
  const { teams, loading, portalProjects, portalProjectsLoading } = useTeam();
  const navigate = useNavigate();
  const settled = !loading && !portalProjectsLoading;

  useEffect(() => {
    if (!settled) {
      return;
    }
    if (teams.length === 0 && portalProjects.length > 0) {
      navigate({ to: '/-/portals', replace: true });
    }
  }, [settled, teams, portalProjects, navigate]);

  if (settled && teams.length === 0 && portalProjects.length === 0) {
    return <NoTeamsPage />;
  }
  return null;
}

function AppLayout() {
  return (
    <SidebarNavProvider>
      <SidebarProvider>
        <TeamProvider>
          <AppShell />
        </TeamProvider>
      </SidebarProvider>
    </SidebarNavProvider>
  );
}

// Everything under <team-slug>.<portal root domain>. The team comes from the
// hostname, so there's no ownership check here; access is checked below.
function PortalOnlyShell() {
  const { portalProjectsLoading } = useTeam();
  // The branding request 404s unless the viewer is a team or portal member,
  // so it's the access check for the whole portal.
  const { isNotFound, isPending, unavailableMessage } = usePortalAccessStatus();

  // Blank rather than a spinner, so nothing flashes before branding loads.
  if (portalProjectsLoading || isPending) {
    return null;
  }

  if (isNotFound) {
    return <RouteNotFoundPage />;
  }

  if (unavailableMessage) {
    return (
      <div className="flex min-h-screen items-center justify-center px-6 text-center text-sm text-text-muted">
        {unavailableMessage}
      </div>
    );
  }

  return <PortalShell />;
}

function PortalOnlyLayout() {
  return (
    <SidebarNavProvider>
      <TeamProvider>
        <PortalBrandingProvider>
          <PortalDocumentTitle />
          <PortalOnlyShell />
        </PortalBrandingProvider>
      </TeamProvider>
    </SidebarNavProvider>
  );
}

// Slugs come first in every path, so non-slug pages sit behind '-'
// (/-/account, /<team>/-/users). toSlug never yields '-', so they can't clash.

const rootRoute = createRootRoute({
  component: RootLayout,
  notFoundComponent: RouteNotFoundPage
});

const signInRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '-/sign-in',
  component: SignInPage
});

// Public: no sign-in, so anyone holding a report PDF can check it.
const reportVerifyRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '-/verify',
  component: ReportVerifyPage
});

const guardedLayoutRoute = createRoute({
  getParentRoute: () => rootRoute,
  id: '_guarded',
  component: GuardedLayout
});

const appLayoutRoute = createRoute({
  getParentRoute: () => guardedLayoutRoute,
  id: '_app',
  component: AppLayout
});

const inviteRoute = createRoute({
  getParentRoute: () => guardedLayoutRoute,
  path: '-/invite/$token',
  component: InviteAcceptPage
});

const indexRoute = createRoute({
  getParentRoute: () => appLayoutRoute,
  path: '/',
  component: IndexPage
});

const accountRoute = createRoute({
  getParentRoute: () => appLayoutRoute,
  path: '-/account',
  component: AccountPage
});

// Plugins' own pages (DashboardPlugin.pages).
const pluginPageRoutes = getPlugins().flatMap((plugin) =>
  (plugin.pages ?? []).map((page) =>
    createRoute({
      getParentRoute: () => appLayoutRoute,
      path: page.path,
      component: page.component,
      validateSearch: page.validateSearch
    })
  )
);

const portalAccessRoute = createRoute({
  getParentRoute: () => appLayoutRoute,
  path: '-/portals',
  component: PortalAccessPage
});

const teamLayoutRoute = createRoute({
  getParentRoute: () => appLayoutRoute,
  path: '$teamId',
  component: TeamLayout
});

const teamIndexRoute = createRoute({
  getParentRoute: () => teamLayoutRoute,
  path: '/',
  component: TeamPage
});

const teamUsersRoute = createRoute({
  getParentRoute: () => teamLayoutRoute,
  path: '-/users',
  component: UsersPage
});

const teamManagementRoute = createRoute({
  getParentRoute: () => teamLayoutRoute,
  path: '-/management',
  component: ManagementPage
});

const teamPortalsRoute = createRoute({
  getParentRoute: () => teamLayoutRoute,
  path: '-/portals',
  component: PortalsPage
});

const projectRoute = createRoute({
  getParentRoute: () => appLayoutRoute,
  path: '$teamId/$projectSlug',
  component: ProjectPage
});

function ProjectIndexRedirect() {
  const { teamId, projectSlug } = useParams({ strict: false });
  const navigate = useNavigate();
  navigate({
    to: '/$teamId/$projectSlug/traces',
    params: { teamId: teamId!, projectSlug: projectSlug! },
    search: { page: 1 },
    replace: true
  });
  return null;
}

const projectIndexRoute = createRoute({
  getParentRoute: () => projectRoute,
  path: '/',
  component: ProjectIndexRedirect
});

function LiveTracesPage() {
  const { teamId, projectSlug } = useParams({ strict: false });
  return <TracesPage key={`${teamId}/${projectSlug}/live`} sandbox={false} />;
}

function SandboxTracesPage() {
  const { teamId, projectSlug } = useParams({ strict: false });
  return <TracesPage key={`${teamId}/${projectSlug}/sandbox`} sandbox={true} />;
}

function LiveTraceDetailPage() {
  return <TraceDetailPage sandbox={false} />;
}

function SandboxTraceDetailPage() {
  return <TraceDetailPage sandbox={true} />;
}

function validateTracesSearch(search: Record<string, unknown>): {
  page: number;
  name?: string;
  env?: string;
  filter?: string[];
  match?: 'any';
} & Partial<PeriodSearch> {
  const page = Number(search.page);
  return {
    // Every key, even unset, so an unparseable period is dropped from the URL.
    ...parsePeriodSearch(search),
    page: Number.isInteger(page) && page > 0 ? page : 1,
    ...(typeof search.name === 'string' && search.name
      ? { name: search.name }
      : {}),
    ...(typeof search.env === 'string' && search.env
      ? { env: search.env }
      : {}),
    ...(Array.isArray(search.filter)
      ? {
          filter: (search.filter as unknown[]).filter(
            (f): f is string => typeof f === 'string'
          )
        }
      : typeof search.filter === 'string' && search.filter
        ? { filter: [search.filter] }
        : {}),
    // All the filters is the default, so only 'any' is ever carried.
    ...(search.match === 'any' ? { match: 'any' as const } : {})
  };
}

const projectTracesRoute = createRoute({
  getParentRoute: () => projectRoute,
  path: 'traces',
  component: LiveTracesPage,
  validateSearch: validateTracesSearch
});

const projectTraceDetailRoute = createRoute({
  getParentRoute: () => projectRoute,
  path: 'traces/$traceId',
  component: LiveTraceDetailPage
});

// Static `traces/group` outranks the dynamic `traces/$traceId` sibling.
const projectTraceGroupRoute = createRoute({
  getParentRoute: () => projectRoute,
  path: 'traces/group',
  component: TraceGroupPage,
  validateSearch: validateTraceGroupSearch
});

const projectTraceCompareRoute = createRoute({
  getParentRoute: () => projectRoute,
  path: 'traces/compare',
  component: TraceComparePage,
  validateSearch: validateTraceCompareSearch
});

const projectSandboxTracesRoute = createRoute({
  getParentRoute: () => projectRoute,
  path: 'traces/sandbox',
  component: SandboxTracesPage,
  validateSearch: validateTracesSearch
});

const projectSandboxTraceDetailRoute = createRoute({
  getParentRoute: () => projectRoute,
  path: 'traces/sandbox/$traceId',
  component: SandboxTraceDetailPage
});

const projectSettingsRoute = createRoute({
  getParentRoute: () => projectRoute,
  path: 'settings',
  component: SettingsPage
});

// API keys moved into project settings; keep old links working.
function ProjectKeysRedirect() {
  const { teamId, projectSlug } = useParams({ strict: false });
  const navigate = useNavigate();
  navigate({
    to: '/$teamId/$projectSlug/settings',
    params: { teamId: teamId!, projectSlug: projectSlug! },
    replace: true
  });
  return null;
}

const projectKeysRoute = createRoute({
  getParentRoute: () => projectRoute,
  path: 'keys',
  component: ProjectKeysRedirect
});

// Old link: portals moved from projects to the team.
const projectMembersRoute = createRoute({
  getParentRoute: () => projectRoute,
  path: 'manage-portals',
  beforeLoad: ({ params }) => {
    throw redirect({
      to: '/$teamId/-/portals',
      params: { teamId: params.teamId }
    });
  }
});

const projectIngestFailuresRoute = createRoute({
  getParentRoute: () => projectRoute,
  path: 'ingest-failures',
  component: IngestFailuresPage
});

const projectIssuesRoute = createRoute({
  getParentRoute: () => projectRoute,
  path: 'issues',
  component: IssuesPage
});

const projectIssueRoute = createRoute({
  getParentRoute: () => projectRoute,
  path: 'issues/$issueId',
  component: IssuePage
});

const projectSummariesRoute = createRoute({
  getParentRoute: () => projectRoute,
  path: 'summaries',
  component: SummariesPage
});

function withReportsPlan(Page: () => React.ReactNode) {
  return function ReportsPlanPage() {
    return (
      <RequireReports>
        <Page />
      </RequireReports>
    );
  };
}

const projectReportsRoute = createRoute({
  getParentRoute: () => projectRoute,
  path: 'reports',
  component: withReportsPlan(ReportsPage)
});

const projectReportTemplateRoute = createRoute({
  getParentRoute: () => projectRoute,
  path: 'reports/templates/$templateId',
  component: withReportsPlan(ReportTemplatePage),
  validateSearch: validateTemplateSearch
});

const projectReportTemplateVersionRoute = createRoute({
  getParentRoute: () => projectRoute,
  path: 'reports/templates/$templateId/versions/$version',
  component: withReportsPlan(ReportTemplateVersionPage)
});

const projectReportLabelsRoute = createRoute({
  getParentRoute: () => projectRoute,
  path: 'reports/labels',
  component: withReportsPlan(ReportLabelsPage)
});

const projectReportRoute = createRoute({
  getParentRoute: () => projectRoute,
  path: 'reports/$reportId',
  component: withReportsPlan(ReportViewPage)
});

function withRecordsPlan(Page: () => React.ReactNode) {
  return function RecordsPlanPage() {
    return (
      <RequireRecords>
        <Page />
      </RequireRecords>
    );
  };
}

const projectRecordsRoute = createRoute({
  getParentRoute: () => projectRoute,
  path: 'records',
  component: withRecordsPlan(RecordsPage),
  validateSearch: (search: Record<string, unknown>): { set?: string } =>
    typeof search.set === 'string' ? { set: search.set } : {}
});

const projectRecordRoute = createRoute({
  getParentRoute: () => projectRoute,
  path: 'records/$recordSetId/$traceId',
  component: withRecordsPlan(RecordPage),
  validateSearch: validateRecordSearch
});

// Old link: record sets are tabs of the Records page.
const projectRecordSetsRoute = createRoute({
  getParentRoute: () => projectRoute,
  path: 'records/sets',
  beforeLoad: ({ params }) => {
    throw redirect({ to: '/$teamId/$projectSlug/records', params });
  }
});

const projectRecordSetRoute = createRoute({
  getParentRoute: () => projectRoute,
  path: 'records/sets/$recordSetId',
  component: withRecordsPlan(RecordSetPage)
});

// Unguarded: the page sends them on to the portal to sign in.
const projectInviteRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '-/project-invite/$token',
  component: ProjectInviteAcceptPage
});

const oauthConsentRoute = createRoute({
  getParentRoute: () => guardedLayoutRoute,
  path: '-/oauth-consent',
  component: OAuthConsentPage
});

const appRouteTree = rootRoute.addChildren([
  signInRoute,
  reportVerifyRoute,
  projectInviteRoute,
  guardedLayoutRoute.addChildren([
    inviteRoute,
    oauthConsentRoute,
    appLayoutRoute.addChildren([
      indexRoute,
      accountRoute,
      portalAccessRoute,
      ...pluginPageRoutes,
      teamLayoutRoute.addChildren([
        teamIndexRoute,
        teamUsersRoute,
        teamManagementRoute,
        teamPortalsRoute
      ]),
      projectRoute.addChildren([
        projectIndexRoute,
        projectTracesRoute,
        projectTraceGroupRoute,
        projectTraceCompareRoute,
        projectTraceDetailRoute,
        projectSandboxTracesRoute,
        projectSandboxTraceDetailRoute,
        projectSettingsRoute,
        projectKeysRoute,
        projectMembersRoute,
        projectIssuesRoute,
        projectIssueRoute,
        projectIngestFailuresRoute,
        projectSummariesRoute,
        projectReportsRoute,
        projectReportTemplateRoute,
        projectReportTemplateVersionRoute,
        projectReportLabelsRoute,
        projectReportRoute,
        projectRecordsRoute,
        projectRecordRoute,
        projectRecordSetsRoute,
        projectRecordSetRoute
      ])
    ])
  ])
]);

export const appRouter = createRouter({
  routeTree: appRouteTree,
  scrollToTopSelectors: ['#app-scroll']
});

// --- Portal-only tree, for <team-slug>.<portal root domain> and plugins' hosts ---
//
// addChildren() mutates routes in place, so this tree needs its own route
// instances even where the components match appRouteTree's.

const portalRootRoute = createRootRoute({
  component: RootLayout,
  notFoundComponent: RouteNotFoundPage
});

const portalSignInRoute = createRoute({
  getParentRoute: () => portalRootRoute,
  path: '-/sign-in',
  component: PortalSignInPage
});

const portalGuardedRoute = createRoute({
  getParentRoute: () => portalRootRoute,
  id: '_guarded',
  component: GuardedLayout
});

// Unguarded: the page looks the invitation up before sending anyone to sign in.
const portalInviteRoute = createRoute({
  getParentRoute: () => portalRootRoute,
  path: '$portalSlug/-/invite/$token',
  component: PortalInvitePage
});

const portalOnlyLayoutRoute = createRoute({
  getParentRoute: () => portalGuardedRoute,
  id: '_portal',
  component: PortalOnlyLayout
});

const portalScopeRoute = createRoute({
  getParentRoute: () => portalOnlyLayoutRoute,
  path: '$portalSlug',
  component: Outlet
});

type PortalRedirect = { to: string; search?: Record<string, unknown> };

function usePortalProjectRedirect(target: PortalRedirect | null) {
  const navigate = useNavigate() as unknown as PortalNavigate;
  // By value: `search` is a new object every render.
  const key = target && JSON.stringify(target);
  useEffect(() => {
    if (key) {
      const { to, search } = JSON.parse(key) as PortalRedirect;
      navigate({ to, search, replace: true });
    }
  }, [navigate, key]);
}

// The overview for several projects, else the one project's traces.
function PortalIndexPage() {
  const { portalSlug } = useParams({ strict: false }) as {
    portalSlug: string;
  };
  const { projects } = usePortalProjects();
  const only = projects.length === 1 ? projects[0] : null;
  usePortalProjectRedirect(
    only
      ? {
          to: portalPath(`${portalSlug}/${only.slug}`, '/traces'),
          search: { page: 1 }
        }
      : null
  );
  if (projects.length === 0) {
    return (
      <EmptyState
        title="Nothing here yet"
        description="This portal will show its services here once they're set up."
        className="pt-0"
      />
    );
  }
  return projects.length > 1 ? (
    <PortalOverviewPage portalSlug={portalSlug} />
  ) : null;
}

const portalIndexRoute = createRoute({
  getParentRoute: () => portalScopeRoute,
  path: '/',
  component: PortalIndexPage
});

function PortalProjectScope() {
  const { project } = usePortalProjects();
  if (!project) {
    // PortalOnlyShell has loaded the projects, so this one doesn't exist.
    return <RouteNotFoundPage />;
  }
  return <ProjectPage />;
}

const portalProjectRoute = createRoute({
  getParentRoute: () => portalScopeRoute,
  path: '$portalProjectSlug',
  component: PortalProjectScope
});

function PortalProjectIndexRedirect() {
  const { portalSlug } = useRouteSlugs();
  const navigate = useNavigate();
  useEffect(() => {
    (navigate as unknown as PortalNavigate)({
      to: portalPath(portalSlug!, '/traces'),
      search: { page: 1 },
      replace: true
    });
  }, [navigate, portalSlug]);
  return null;
}

const portalProjectIndexRoute = createRoute({
  getParentRoute: () => portalProjectRoute,
  path: '/',
  component: PortalProjectIndexRedirect
});

function PortalLiveTracesPage() {
  const { portalSlug } = useRouteSlugs();
  return <PortalTracesPage key={`portal/${portalSlug}/live`} />;
}

function PortalLiveTraceDetailPage() {
  return <TraceDetailPage sandbox={false} />;
}

function PortalSummariesRoutePage() {
  const { portalSlug } = useRouteSlugs();
  return <PortalSummariesPage key={`portal/${portalSlug}/summaries`} />;
}

const portalTracesRoute = createRoute({
  getParentRoute: () => portalProjectRoute,
  path: 'traces',
  component: PortalLiveTracesPage,
  validateSearch: validateTracesSearch
});

const portalTraceDetailRoute = createRoute({
  getParentRoute: () => portalProjectRoute,
  path: 'traces/$traceId',
  component: PortalLiveTraceDetailPage
});

const portalTraceGroupRoute = createRoute({
  getParentRoute: () => portalProjectRoute,
  path: 'traces/group',
  component: TraceGroupPage,
  validateSearch: validateTraceGroupSearch
});

const portalTraceCompareRoute = createRoute({
  getParentRoute: () => portalProjectRoute,
  path: 'traces/compare',
  component: TraceComparePage,
  validateSearch: validateTraceCompareSearch
});

const portalSummariesRoute = createRoute({
  getParentRoute: () => portalProjectRoute,
  path: 'summaries',
  component: PortalSummariesRoutePage
});

const portalReportsRoute = createRoute({
  getParentRoute: () => portalProjectRoute,
  path: 'reports',
  component: PortalReportsPage
});

const portalReportRoute = createRoute({
  getParentRoute: () => portalProjectRoute,
  path: 'reports/$reportId',
  component: PortalReportViewPage
});

const portalRecordsRoute = createRoute({
  getParentRoute: () => portalProjectRoute,
  path: 'records',
  component: PortalRecordsPage
});

const portalRecordRoute = createRoute({
  getParentRoute: () => portalProjectRoute,
  path: 'records/$recordSetId/$traceId',
  component: PortalRecordPage,
  validateSearch: validateRecordSearch
});

const portalRouteTree = portalRootRoute.addChildren([
  portalSignInRoute,
  portalInviteRoute,
  portalGuardedRoute.addChildren([
    portalOnlyLayoutRoute.addChildren([
      portalScopeRoute.addChildren([
        portalIndexRoute,
        portalProjectRoute.addChildren([
          portalProjectIndexRoute,
          portalTracesRoute,
          portalTraceGroupRoute,
          portalTraceCompareRoute,
          portalTraceDetailRoute,
          portalSummariesRoute,
          portalReportsRoute,
          portalReportRoute,
          portalRecordsRoute,
          portalRecordRoute
        ])
      ])
    ])
  ])
]);

export const portalRouter = createRouter({ routeTree: portalRouteTree });

// Register.router must be one static type, so the portal router is cast to
// the app router's. Portal navigations use untyped `to: string` instead.
export const router = getPortalTeamSlug()
  ? (portalRouter as unknown as typeof appRouter)
  : appRouter;

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof appRouter;
  }
}
