type RecordsScope = readonly unknown[];

export const queryKeys = {
  teams: () => ['teams'] as const,
  teamMembers: (teamSlug: string) => ['teams', teamSlug, 'members'] as const,
  myInvitations: () => ['invitations'] as const,
  projects: (teamSlug: string) => ['teams', teamSlug, 'projects'] as const,
  projectActivity: (teamSlug: string) =>
    ['teams', teamSlug, 'project-activity'] as const,
  project: (teamSlug: string, projectSlug: string, portalSlug?: string) =>
    portalSlug
      ? (['portal', teamSlug, portalSlug, 'project'] as const)
      : (['teams', teamSlug, 'projects', projectSlug] as const),
  environmentPurges: (teamSlug: string, projectSlug: string) =>
    ['teams', teamSlug, 'projects', projectSlug, 'environment-purges'] as const,
  environmentPurgePreview: (
    teamSlug: string,
    projectSlug: string,
    environment: string
  ) =>
    [
      'teams',
      teamSlug,
      'projects',
      projectSlug,
      'environment-purges',
      'preview',
      environment
    ] as const,
  traces: (
    teamSlug: string,
    projectSlug: string,
    portalSlug: string | undefined,
    params: object
  ) =>
    [
      'teams',
      teamSlug,
      projectSlug,
      'traces',
      portalSlug ?? null,
      params
    ] as const,
  traceFilterKeys: (
    teamSlug: string,
    projectSlug: string,
    portalSlug: string | undefined,
    sandbox: boolean
  ) =>
    [
      'teams',
      teamSlug,
      projectSlug,
      'traces',
      'filters',
      portalSlug ?? null,
      { sandbox }
    ] as const,
  traceEnvironments: (
    teamSlug: string,
    projectSlug: string,
    portalSlug: string | undefined,
    sandbox: boolean
  ) =>
    [
      'teams',
      teamSlug,
      projectSlug,
      'traces',
      'environments',
      portalSlug ?? null,
      { sandbox }
    ] as const,
  trace: (
    teamSlug: string,
    projectSlug: string,
    portalSlug: string | undefined,
    traceId: string,
    sandbox: boolean
  ) =>
    [
      'teams',
      teamSlug,
      projectSlug,
      'traces',
      traceId,
      portalSlug ?? null,
      { sandbox }
    ] as const,
  traceLookups: (
    teamSlug: string,
    projectSlug: string,
    portalSlug: string | undefined,
    traceId: string,
    sandbox: boolean
  ) =>
    [
      ...queryKeys.trace(teamSlug, projectSlug, portalSlug, traceId, sandbox),
      'lookups'
    ] as const,
  traceLookupResult: (
    teamSlug: string,
    projectSlug: string,
    portalSlug: string | undefined,
    traceId: string,
    sandbox: boolean,
    lookupId: string
  ) =>
    [
      ...queryKeys.traceLookups(
        teamSlug,
        projectSlug,
        portalSlug,
        traceId,
        sandbox
      ),
      lookupId
    ] as const,
  lookups: (teamSlug: string, projectSlug: string) =>
    ['teams', teamSlug, 'projects', projectSlug, 'lookups'] as const,
  // Invalidate with isTraceLookups when a project's lookups change.
  projectTraces: (teamSlug: string, projectSlug: string) =>
    ['teams', teamSlug, projectSlug, 'traces'] as const,
  apiKeys: (teamSlug: string, projectSlug: string) =>
    ['teams', teamSlug, projectSlug, 'keys'] as const,
  portals: (teamSlug: string) => ['teams', teamSlug, 'portals'] as const,
  portalMembers: (teamSlug: string, portalId: string) =>
    ['teams', teamSlug, 'portals', portalId, 'members'] as const,
  portalInvitations: (teamSlug: string, portalId: string) =>
    ['teams', teamSlug, 'portals', portalId, 'invitations'] as const,
  portalApiKeys: (teamSlug: string, portalId: string) =>
    ['teams', teamSlug, 'portals', portalId, 'api-keys'] as const,
  portalOverview: (teamSlug: string, portalSlug: string) =>
    ['portal', teamSlug, portalSlug, 'overview'] as const,
  portalStatus: (teamSlug: string, portalSlug: string) =>
    ['portal', teamSlug, portalSlug, 'status'] as const,
  // Keeps team and portal record caches separate.
  recordsScope: (
    teamSlug: string,
    audience: 'project' | 'portal',
    slug: string
  ) => ['teams', teamSlug, 'records', audience, slug] as const,
  recordSets: (teamSlug: string, projectSlug: string) =>
    ['teams', teamSlug, projectSlug, 'record-sets'] as const,
  recordSet: (teamSlug: string, projectSlug: string, recordSetId: string) =>
    ['teams', teamSlug, projectSlug, 'record-sets', recordSetId] as const,
  recordSetPreview: (
    teamSlug: string,
    projectSlug: string,
    definition: object
  ) =>
    [
      'teams',
      teamSlug,
      projectSlug,
      'record-sets',
      'preview',
      definition
    ] as const,
  recordSetSample: (
    teamSlug: string,
    projectSlug: string,
    scope: object,
    trace: string | null = null
  ) =>
    [
      'teams',
      teamSlug,
      projectSlug,
      'record-sets',
      'sample',
      scope,
      trace
    ] as const,
  recordSetCalculations: (
    teamSlug: string,
    projectSlug: string,
    input: object
  ) =>
    [
      'teams',
      teamSlug,
      projectSlug,
      'record-sets',
      'calculations',
      input
    ] as const,
  browsableRecordSets: (scope: RecordsScope) => [...scope, 'sets'] as const,
  records: (scope: RecordsScope, recordSetId: string, query: object) =>
    [...scope, recordSetId, query] as const,
  record: (
    scope: RecordsScope,
    recordSetId: string,
    traceId: string,
    childOrder: number | null
  ) => [...scope, recordSetId, traceId, childOrder] as const,
  savedViews: (scope: RecordsScope) => [...scope, 'views'] as const,
  sharedViews: (teamSlug: string, projectSlug: string, portalId: string) =>
    ['teams', teamSlug, projectSlug, 'portals', portalId, 'views'] as const,
  portalBranding: (teamSlug: string, portalSlug: string) =>
    ['teams', teamSlug, 'portal', portalSlug, 'portal-branding'] as const,
  myProjectMemberships: () => ['users', 'project-memberships'] as const,
  entitlements: (teamSlug: string) =>
    ['teams', teamSlug, 'entitlements'] as const,
  self: () => ['users', 'self'] as const,
  oauthConnections: () => ['users', 'oauth-connections'] as const,
  oauthConsentRequest: (requestId: string | null) =>
    ['oauth-consent', requestId] as const,
  // Under self, so invalidating self takes this too.
  session: () => ['users', 'self', 'session'] as const,
  defaultReportTemplates: (teamSlug: string, projectSlug: string) =>
    ['teams', teamSlug, projectSlug, 'reports', 'defaults'] as const,
  reportTemplates: (teamSlug: string, projectSlug: string) =>
    ['teams', teamSlug, projectSlug, 'reports', 'templates'] as const,
  reportTemplate: (teamSlug: string, projectSlug: string, templateId: string) =>
    [
      'teams',
      teamSlug,
      projectSlug,
      'reports',
      'templates',
      templateId
    ] as const,
  // Nested so refreshing the template refreshes these.
  reportTemplateVersions: (
    teamSlug: string,
    projectSlug: string,
    templateId: string
  ) =>
    [
      'teams',
      teamSlug,
      projectSlug,
      'reports',
      'templates',
      templateId,
      'versions'
    ] as const,
  // Nested so a save refreshes which one is current.
  reportTemplateVersion: (
    teamSlug: string,
    projectSlug: string,
    templateId: string,
    version: number
  ) =>
    [
      'teams',
      teamSlug,
      projectSlug,
      'reports',
      'templates',
      templateId,
      'versions',
      version
    ] as const,
  // `portal`: null for team-only reports, undefined for all.
  reports: (
    teamSlug: string,
    projectSlug: string,
    templateId: string | undefined,
    portal?: string | null
  ) =>
    [
      'teams',
      teamSlug,
      projectSlug,
      'reports',
      'list',
      templateId ?? null,
      portal === undefined ? 'all' : (portal ?? 'none')
    ] as const,
  report: (teamSlug: string, projectSlug: string, reportId: string) =>
    ['teams', teamSlug, projectSlug, 'reports', 'report', reportId] as const,
  portalReports: (teamSlug: string, portalSlug: string) =>
    ['teams', teamSlug, 'portal', portalSlug, 'reports'] as const,
  portalReport: (teamSlug: string, portalSlug: string, reportId: string) =>
    ['teams', teamSlug, 'portal', portalSlug, 'reports', reportId] as const,
  reportPortals: (teamSlug: string, projectSlug: string) =>
    ['teams', teamSlug, projectSlug, 'reports', 'portals'] as const,
  reportLabels: (teamSlug: string, projectSlug: string, portal?: string) =>
    [
      'teams',
      teamSlug,
      projectSlug,
      'reports',
      'labels',
      portal ?? null
    ] as const,
  retainedReports: (
    teamSlug: string,
    projectSlug: string,
    portalId?: string,
    templateId?: string
  ) =>
    [
      'teams',
      teamSlug,
      projectSlug,
      'reports',
      'retained',
      portalId ?? null,
      templateId ?? null
    ] as const,
  ingestFailures: (teamSlug: string, projectSlug: string, page: number) =>
    ['teams', teamSlug, projectSlug, 'ingest-failures', { page }] as const,
  // Lists, single issues and the sidebar's count alike.
  projectIssues: (teamSlug: string, projectSlug: string) =>
    ['teams', teamSlug, projectSlug, 'issues'] as const,
  issues: (
    teamSlug: string,
    projectSlug: string,
    status: string,
    page: number
  ) =>
    [
      ...queryKeys.projectIssues(teamSlug, projectSlug),
      'list',
      { status, page }
    ] as const,
  issue: (teamSlug: string, projectSlug: string, issueId: string) =>
    [
      ...queryKeys.projectIssues(teamSlug, projectSlug),
      'detail',
      issueId
    ] as const,
  alertRules: (teamSlug: string, projectSlug: string) =>
    ['teams', teamSlug, projectSlug, 'alert-rules'] as const,
  traceGroups: (
    teamSlug: string,
    projectSlug: string,
    portalSlug: string | undefined,
    params: object
  ) =>
    [
      'teams',
      teamSlug,
      projectSlug,
      'traces',
      'groups',
      portalSlug ?? null,
      params
    ] as const,
  traceGroupSummary: (
    teamSlug: string,
    projectSlug: string,
    portalSlug: string | undefined,
    params: object
  ) =>
    [
      'teams',
      teamSlug,
      projectSlug,
      'traces',
      'groups',
      'summary',
      portalSlug ?? null,
      params
    ] as const,
  traceGroupRuns: (
    teamSlug: string,
    projectSlug: string,
    portalSlug: string | undefined,
    params: object
  ) =>
    [
      'teams',
      teamSlug,
      projectSlug,
      'traces',
      'groups',
      'runs',
      portalSlug ?? null,
      params
    ] as const,
  traceDailyStats: (
    teamSlug: string,
    projectSlug: string,
    portalSlug: string | undefined,
    params: object
  ) =>
    [
      'teams',
      teamSlug,
      projectSlug,
      'traces',
      'daily',
      portalSlug ?? null,
      params
    ] as const
};

// Matches traceLookups lists, not the records behind them.
export const isTraceLookups = (queryKey: readonly unknown[]) =>
  queryKey.length === 8 && queryKey[7] === 'lookups';
