import { relations, sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  check,
  date,
  foreignKey,
  index,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uuid,
  jsonb,
  uniqueIndex,
  unique,
  integer
} from 'drizzle-orm/pg-core';
import type { AnyPgColumn } from 'drizzle-orm/pg-core';

export const teamMemberRole = pgEnum('team_member_role', [
  'admin',
  'developer',
  'member'
]);

export const users = pgTable(
  'users',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    firstName: text('first_name').notNull(),
    lastName: text('last_name').notNull(),
    email: text('email').unique().notNull(),
    // Latest sign-in only; sessions don't outlive sign-out, so they can't record it.
    lastSignInAt: timestamp('last_sign_in_at'),
    lastSignInIp: text('last_sign_in_ip'),
    dateCreated: timestamp('date_created').notNull().defaultNow(),
    dateUpdated: timestamp('date_updated').notNull().defaultNow()
  },
  (t) => [index('users_email_lower_idx').on(sql`lower(${t.email})`)]
);

// One-time sign-in code. The id goes to the requesting browser and must come
// back with the code, so a code alone is useless.
export const authCodes = pgTable(
  'auth_codes',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    email: text('email').notNull(),
    codeHash: text('code_hash').notNull(),
    attempts: integer('attempts').notNull().default(0),
    dateCreated: timestamp('date_created').notNull().defaultNow(),
    dateExpires: timestamp('date_expires').notNull(),
    dateConsumed: timestamp('date_consumed'),
    // Set when requested from a trusted device: rate-limited per device, not per address.
    device: uuid('device').references(() => trustedDevices.id, {
      onDelete: 'set null'
    })
  },
  (t) => [index('auth_codes_email_created_idx').on(t.email, t.dateCreated)]
);

// A browser that has signed in with an address before. It gets its own code
// rate limit, so others spamming the address can't lock its owner out. Never
// grants a sign-in by itself.
export const trustedDevices = pgTable('trusted_devices', {
  id: uuid('id').primaryKey().defaultRandom(),
  email: text('email').notNull(),
  tokenHash: text('token_hash').unique().notNull(),
  dateCreated: timestamp('date_created').notNull().defaultNow(),
  dateExpires: timestamp('date_expires').notNull()
});

export const sessions = pgTable(
  'sessions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    user: uuid('user')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    tokenHash: text('token_hash').unique().notNull(),
    userAgent: text('user_agent'),
    ip: text('ip'),
    dateCreated: timestamp('date_created').notNull().defaultNow(),
    dateExpires: timestamp('date_expires').notNull()
  },
  (t) => [index('sessions_user_idx').on(t.user)]
);

// An OAuth client registered dynamically to connect over MCP. The id is its client_id.
export const oauthClients = pgTable('oauth_clients', {
  id: text('id').primaryKey(),
  // RFC 7591 registration, with the client secret hashed (see middleware/mcpAuth.ts).
  info: jsonb('info').$type<Record<string, unknown>>().notNull(),
  dateCreated: timestamp('date_created').notNull().defaultNow(),
  // Clients never authorized are cleared after a day.
  dateLastAuthorized: timestamp('date_last_authorized')
});

// A pending OAuth authorization; the id opens the consent page. Once allowed,
// holds the single-use code the client exchanges for tokens.
export const oauthAuthorizations = pgTable('oauth_authorizations', {
  id: uuid('id').primaryKey().defaultRandom(),
  client: text('client')
    .references(() => oauthClients.id, { onDelete: 'cascade' })
    .notNull(),
  redirectUri: text('redirect_uri').notNull(),
  codeChallenge: text('code_challenge').notNull(),
  scopes: text('scopes').array().notNull(),
  state: text('state'),
  // Unset until allowed.
  user: uuid('user').references(() => users.id, { onDelete: 'cascade' }),
  codeHash: text('code_hash').unique(),
  // Revoked if the code is replayed.
  grant: uuid('grant').references((): AnyPgColumn => oauthGrants.id, {
    onDelete: 'set null'
  }),
  dateCreated: timestamp('date_created').notNull().defaultNow(),
  dateExpires: timestamp('date_expires').notNull(),
  dateConsumed: timestamp('date_consumed')
});

// An authorized app (a "connected app"). The refresh token rotates on each use.
export const oauthGrants = pgTable(
  'oauth_grants',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    client: text('client')
      .references(() => oauthClients.id, { onDelete: 'cascade' })
      .notNull(),
    user: uuid('user')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    scopes: text('scopes').array().notNull(),
    refreshTokenHash: text('refresh_token_hash').unique().notNull(),
    // Reuse of the previous token revokes the grant (RFC 9700 4.14.2).
    previousRefreshTokenHash: text('previous_refresh_token_hash').unique(),
    dateCreated: timestamp('date_created').notNull().defaultNow(),
    dateRefreshExpires: timestamp('date_refresh_expires').notNull(),
    dateLastUsed: timestamp('date_last_used')
  },
  (t) => [index('oauth_grants_user_idx').on(t.user)]
);

export const oauthAccessTokens = pgTable(
  'oauth_access_tokens',
  {
    tokenHash: text('token_hash').primaryKey(),
    grant: uuid('grant')
      .references(() => oauthGrants.id, { onDelete: 'cascade' })
      .notNull(),
    dateExpires: timestamp('date_expires').notNull()
  },
  (t) => [index('oauth_access_tokens_grant_idx').on(t.grant)]
);

export const teams = pgTable('teams', {
  id: uuid('id').primaryKey().defaultRandom(),
  slug: text('slug').unique().notNull(),
  name: text('name').notNull(),
  owner: uuid('owner')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  dateCreated: timestamp('date_created').notNull().defaultNow(),
  dateUpdated: timestamp('date_updated').notNull().defaultNow()
});

export const teamMembers = pgTable(
  'team_members',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    team: uuid('team')
      .references(() => teams.id, { onDelete: 'cascade' })
      .notNull(),
    user: uuid('user')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    role: teamMemberRole('role').notNull().default('member'),
    dateCreated: timestamp('date_created').notNull().defaultNow(),
    dateUpdated: timestamp('date_updated').notNull().defaultNow()
  },
  (t) => [uniqueIndex('team_member_unique').on(t.team, t.user)]
);

export const projects = pgTable(
  'projects',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    slug: text('slug').notNull(),
    name: text('name').notNull(),
    team: uuid('team')
      .references(() => teams.id, { onDelete: 'cascade' })
      .notNull(),
    // IANA zone (e.g. 'Australia/Sydney'); drives daily report bucketing
    timezone: text('timezone').notNull().default('Australia/Sydney'),
    dateCreated: timestamp('date_created').notNull().defaultNow(),
    dateUpdated: timestamp('date_updated').notNull().defaultNow()
  },
  (t) => [
    uniqueIndex('project_team_name_unique').on(t.team, t.name),
    uniqueIndex('project_team_slug_unique').on(t.team, t.slug),
    // Target of portal_projects' composite FK. A constraint rather than a
    // uniqueIndex so drizzle-kit creates it before the FK.
    unique('project_id_team_unique').on(t.id, t.team)
  ]
);

export const apiKeys = pgTable(
  'api_keys',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    project: uuid('project')
      .references(() => projects.id, { onDelete: 'cascade' })
      .notNull(),
    name: text('name').notNull(),
    keyId: text('key_id').unique().notNull(),
    keySecret: text('key_secret').notNull(),
    sandbox: boolean('sandbox').notNull().default(false),
    dateCreated: timestamp('date_created').notNull().defaultNow(),
    lastUsed: timestamp('last_used')
  },
  (t) => [index('api_keys_project_idx').on(t.project)]
);

export const retentionPeriod = pgEnum('retention_period', [
  '1d',
  '7d',
  '30d',
  '90d',
  '1y'
]);

export const spanType = pgEnum('span_type', [
  'message',
  'json',
  'table',
  'http',
  'chart',
  'llm',
  'image',
  'db',
  'group'
]);

export const traces = pgTable(
  'traces',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    project: uuid('project')
      .references(() => projects.id, { onDelete: 'cascade' })
      .notNull(),
    name: text('name').notNull(),
    metadata: jsonb('metadata'),
    environment: text('environment'),
    durationMs: integer('duration_ms'),
    retentionPeriod: retentionPeriod('retention_period')
      .notNull()
      .default('30d'),
    dateCreated: timestamp('date_created', { withTimezone: true })
      .notNull()
      .defaultNow(),
    dateExpires: timestamp('date_expires').notNull()
  },
  (t) => [
    index('traces_project_date_idx').on(t.project, t.dateCreated),
    index('traces_metadata_idx').using('gin', t.metadata.op('jsonb_path_ops')),
    index('traces_environment_idx').on(t.environment),
    index('traces_date_expires_idx').on(t.dateExpires)
  ]
);

export const sandboxTraces = pgTable(
  'sandbox_traces',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    project: uuid('project')
      .references(() => projects.id, { onDelete: 'cascade' })
      .notNull(),
    name: text('name').notNull(),
    metadata: jsonb('metadata'),
    environment: text('environment'),
    durationMs: integer('duration_ms'),
    dateCreated: timestamp('date_created').notNull().defaultNow(),
    dateExpires: timestamp('date_expires').notNull()
  },
  (t) => [
    index('sandbox_traces_project_date_idx').on(t.project, t.dateCreated),
    index('sandbox_traces_metadata_idx').using(
      'gin',
      t.metadata.op('jsonb_path_ops')
    ),
    index('sandbox_traces_environment_idx').on(t.environment),
    index('sandbox_traces_date_expires_idx').on(t.dateExpires)
  ]
);

export const spans = pgTable(
  'spans',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    trace: uuid('trace')
      .references(() => traces.id, { onDelete: 'cascade' })
      .notNull(),
    type: spanType('type').notNull(),
    name: text('name').notNull(),
    description: text('description'),
    input: jsonb('input'),
    output: jsonb('output'),
    metadata: jsonb('metadata'),
    alerts: jsonb('alerts'),
    durationMs: integer('duration_ms'),
    order: integer('order').notNull(),
    parentOrder: integer('parent_order'),
    public: boolean('public').notNull().default(false),
    dateCreated: timestamp('date_created', { withTimezone: true })
      .notNull()
      .defaultNow()
  },
  (t) => [
    index('spans_trace_idx').on(t.trace),
    index('spans_public_trace_idx')
      .on(t.trace)
      .where(sql`public = true`),
    // traceGroups.ts only joins alerting spans.
    index('spans_trace_alerts_idx')
      .on(t.trace)
      .where(sql`alerts is not null`)
  ]
);

export const sandboxSpans = pgTable(
  'sandbox_spans',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    trace: uuid('trace')
      .references(() => sandboxTraces.id, { onDelete: 'cascade' })
      .notNull(),
    type: spanType('type').notNull(),
    name: text('name').notNull(),
    description: text('description'),
    input: jsonb('input'),
    output: jsonb('output'),
    metadata: jsonb('metadata'),
    alerts: jsonb('alerts'),
    durationMs: integer('duration_ms'),
    order: integer('order').notNull(),
    parentOrder: integer('parent_order'),
    public: boolean('public').notNull().default(false),
    dateCreated: timestamp('date_created').notNull().defaultNow()
  },
  (t) => [index('sandbox_spans_trace_idx').on(t.trace)]
);

export const usageRecords = pgTable(
  'usage_records',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    team: uuid('team')
      .references(() => teams.id, { onDelete: 'cascade' })
      .notNull(),
    periodStart: timestamp('period_start', { withTimezone: true }).notNull(),
    periodEnd: timestamp('period_end', { withTimezone: true }).notNull(),
    spansIngested: integer('spans_ingested').notNull().default(0)
  },
  (t) => [
    uniqueIndex('usage_records_team_period_idx').on(t.team, t.periodStart),
    index('usage_records_team_idx').on(t.team)
  ]
);

// A client portal at <team>.../<slug>, with its own branding and members.
// Shows the projects linked through portalProjects.
export const portals = pgTable(
  'portals',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    team: uuid('team')
      .references(() => teams.id, { onDelete: 'cascade' })
      .notNull(),
    name: text('name').notNull(),
    // Set from the name at creation and never regenerated, so links keep working.
    slug: text('slug').notNull(),
    description: text('description'),
    branding: jsonb('branding'),
    dateCreated: timestamp('date_created').notNull().defaultNow(),
    dateUpdated: timestamp('date_updated').notNull().defaultNow()
  },
  (t) => [
    uniqueIndex('portal_team_slug_unique').on(t.team, t.slug),
    // See project_id_team_unique.
    unique('portal_id_team_unique').on(t.id, t.team)
  ]
);

// A project shown in a portal, with its filter and portal-facing name. Other
// tables' `portal` columns reference these ids.
export const portalProjects = pgTable(
  'portal_projects',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    portal: uuid('portal').notNull(),
    project: uuid('project').notNull(),
    // The composite FKs below keep portal and project in the same team.
    team: uuid('team').notNull(),
    // Portal members never see the project's own name.
    label: text('label').notNull(),
    // Set from the label at creation and never regenerated.
    slug: text('slug').notNull(),
    description: text('description'),
    metadataFilter: jsonb('metadata_filter'),
    // Workflows shown regardless of metadataFilter, e.g. jobs whose traces
    // carry no client key (see portalSeesTrace).
    sharedWorkflows: text('shared_workflows')
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    // Set by markPortalChange: rollups from rollupsRebuildFrom rolled before
    // rollupsRebuildAt are stale until summarise re-rolls them.
    rollupsRebuildAt: timestamp('rollups_rebuild_at', { withTimezone: true }),
    rollupsRebuildFrom: date('rollups_rebuild_from'),
    dateCreated: timestamp('date_created').notNull().defaultNow(),
    dateUpdated: timestamp('date_updated').notNull().defaultNow()
  },
  (t) => [
    index('portal_projects_project_idx').on(t.project),
    uniqueIndex('portal_projects_portal_project_unique').on(
      t.portal,
      t.project
    ),
    uniqueIndex('portal_projects_portal_slug_unique').on(t.portal, t.slug),
    foreignKey({
      name: 'portal_projects_portal_team_fk',
      columns: [t.portal, t.team],
      foreignColumns: [portals.id, portals.team]
    }).onDelete('cascade'),
    foreignKey({
      name: 'portal_projects_project_team_fk',
      columns: [t.project, t.team],
      foreignColumns: [projects.id, projects.team]
    }).onDelete('cascade')
  ]
);

// A key for the Portal API (/v1/portal), seeing exactly what the portal's
// members see. Only its hash is stored.
export const portalApiKeys = pgTable(
  'portal_api_keys',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    portal: uuid('portal')
      .references(() => portals.id, { onDelete: 'cascade' })
      .notNull(),
    name: text('name').notNull(),
    // Format: portal_<keyId>.<secret>.
    keyId: text('key_id').unique().notNull(),
    keySecret: text('key_secret').notNull(),
    createdBy: uuid('created_by').references(() => users.id, {
      onDelete: 'set null'
    }),
    dateCreated: timestamp('date_created', { withTimezone: true })
      .notNull()
      .defaultNow(),
    lastUsed: timestamp('last_used', { withTimezone: true })
  },
  (t) => [index('portal_api_keys_portal_idx').on(t.portal)]
);

export const portalMembers = pgTable(
  'portal_members',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    user: uuid('user')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    // Cascades only when the team is deleted; deletePortal refuses portals with members.
    portal: uuid('portal')
      .references(() => portals.id, { onDelete: 'cascade' })
      .notNull(),
    dateCreated: timestamp('date_created').notNull().defaultNow()
  },
  (t) => [
    index('portal_members_user_idx').on(t.user),
    uniqueIndex('portal_members_portal_user_unique').on(t.portal, t.user)
  ]
);

export const portalInvitations = pgTable(
  'portal_invitations',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    email: text('email').notNull(),
    token: text('token').unique().notNull(),
    invitedBy: uuid('invited_by')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    portal: uuid('portal')
      .references(() => portals.id, { onDelete: 'cascade' })
      .notNull(),
    dateCreated: timestamp('date_created').notNull().defaultNow(),
    dateExpires: timestamp('date_expires').notNull()
  },
  (t) => [
    index('portal_invitations_email_idx').on(t.email),
    uniqueIndex('portal_invitations_portal_email_unique').on(t.portal, t.email)
  ]
);

export const invitations = pgTable(
  'invitations',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    team: uuid('team')
      .references(() => teams.id, { onDelete: 'cascade' })
      .notNull(),
    email: text('email').notNull(),
    role: teamMemberRole('role').notNull().default('member'),
    token: text('token').unique().notNull(),
    invitedBy: uuid('invited_by')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    dateCreated: timestamp('date_created').notNull().defaultNow(),
    dateExpires: timestamp('date_expires').notNull()
  },
  (t) => [
    index('invitations_team_idx').on(t.team),
    index('invitations_email_idx').on(t.email),
    uniqueIndex('invitations_team_email_unique').on(t.team, t.email)
  ]
);

export const ingestFailures = pgTable(
  'ingest_failures',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    project: uuid('project')
      .references(() => projects.id, { onDelete: 'cascade' })
      .notNull(),
    traceName: text('trace_name'),
    errors: jsonb('errors').notNull(),
    sandbox: boolean('sandbox').notNull().default(false),
    dateCreated: timestamp('date_created').notNull().defaultNow(),
    dateExpires: timestamp('date_expires').notNull()
  },
  (t) => [
    index('ingest_failures_project_idx').on(t.project),
    index('ingest_failures_date_expires_idx').on(t.dateExpires)
  ]
);

// The Postgres queue backend (QUEUE=postgres, platform/src/queue/postgres.ts).
// visibleAt works like SQS's visibility timeout.
export const queueMessages = pgTable(
  'queue_messages',
  {
    id: bigint('id', { mode: 'number' })
      .primaryKey()
      .generatedAlwaysAsIdentity(),
    queue: text('queue').notNull(),
    body: text('body').notNull(),
    receiveCount: integer('receive_count').notNull().default(0),
    visibleAt: timestamp('visible_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    dateCreated: timestamp('date_created', { withTimezone: true })
      .notNull()
      .defaultNow()
  },
  (t) => [index('queue_messages_queue_visible_at_idx').on(t.queue, t.visibleAt)]
);

// Rollup state per project per local day. Final once rolled with no late
// write since (see isFinal). lateWriteAt marks a trace ingested late into a
// possibly rolled day, queueing it for a re-roll.
export const projectSummaryDays = pgTable(
  'project_summary_days',
  {
    project: uuid('project')
      .references(() => projects.id, { onDelete: 'cascade' })
      .notNull(),
    date: date('date').notNull(),
    rollCount: integer('roll_count').notNull().default(0),
    // Start of the transaction that last rolled this day.
    dateRolled: timestamp('date_rolled', { withTimezone: true }),
    // Fixed at the first roll; a project timezone change only affects later days.
    timezone: text('timezone'),
    lateWriteAt: timestamp('late_write_at', { withTimezone: true }),
    // Set once purge deletes any of the day's traces; re-rolls then only add.
    purgedAt: timestamp('purged_at', { withTimezone: true }),
    // Last archive of the day's in-scope traces (db/src/archive.ts).
    archivedAt: timestamp('archived_at', { withTimezone: true })
  },
  (t) => [primaryKey({ columns: [t.project, t.date] })]
);

// Per-workflow daily rollup behind reports: one row set for the project
// (portal = null) plus one per portal. Kept 25 months.
export const projectTraceSummaries = pgTable(
  'project_trace_summaries',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    project: uuid('project')
      .references(() => projects.id, { onDelete: 'cascade' })
      .notNull(),
    portal: uuid('portal').references(() => portalProjects.id, {
      onDelete: 'cascade'
    }),
    date: date('date').notNull(),
    environment: text('environment'),
    name: text('name').notNull(),
    totalTraces: integer('total_traces').notNull(),
    errorTraces: integer('error_traces').notNull(),
    warnTraces: integer('warn_traces').notNull(),
    durationSumMs: bigint('duration_sum_ms', { mode: 'number' }).notNull(),
    // Every run's duration, so percentiles match the dashboard for any period.
    durations: integer('durations').array().notNull(),
    // { [reason]: traceCount } for error alerts, top 50 + '_other'.
    errorReasons: jsonb('error_reasons').notNull(),
    // { [key]: { sum, count } }.
    numericSums: jsonb('numeric_sums').notNull().default({}),
    // The following feed the dashboard's Summaries, not reports, so they're
    // excluded from dayFingerprints. Null on older rows.
    spanCount: integer('span_count'),
    lastSeen: timestamp('last_seen', { withTimezone: true }),
    // As errorReasons, for warn alerts.
    warnReasons: jsonb('warn_reasons'),
    // Tells an ongoing issue from a past one.
    lastStatus: text('last_status').$type<'ok' | 'warn' | 'error'>()
  },
  (t) => [
    unique('project_trace_summaries_unique')
      .on(t.project, t.portal, t.date, t.environment, t.name)
      .nullsNotDistinct(),
    index('project_trace_summaries_project_date_idx').on(
      t.project,
      t.portal,
      t.date
    )
  ]
);

// One row per alerting trace, written by the roll-up. No FK, so it outlives
// the trace. Kept 25 months.
export const projectExceptionLog = pgTable(
  'project_exception_log',
  {
    trace: uuid('trace').primaryKey(),
    project: uuid('project')
      .references(() => projects.id, { onDelete: 'cascade' })
      .notNull(),
    date: date('date').notNull(),
    dateCreated: timestamp('date_created', { withTimezone: true }).notNull(),
    name: text('name').notNull(),
    environment: text('environment'),
    status: text('status').notNull(),
    // [{ status, reason }], distinct, from every alerting span.
    reasons: jsonb('reasons').notNull(),
    // { [portalId]: reasons } limited to spans the portal can see.
    portalReasons: jsonb('portal_reasons').notNull().default({})
  },
  (t) => [index('project_exception_log_project_date_idx').on(t.project, t.date)]
);

// Chosen per template; stamped on each report as its expiry.
export const reportRetention = pgEnum('report_retention', [
  '90d',
  '6m',
  '1y',
  '2y',
  '3y',
  '7y',
  'forever'
]);

// Limits the core enforces, set by a plugin. No row or a null limit means
// unlimited; features default to on.
export const teamEntitlements = pgTable('team_entitlements', {
  team: uuid('team')
    .primaryKey()
    .references(() => teams.id, { onDelete: 'cascade' }),
  portals: boolean('portals').notNull().default(true),
  mcp: boolean('mcp').notNull().default(true),
  reports: boolean('reports').notNull().default(true),
  reportScheduling: boolean('report_scheduling').notNull().default(true),
  auditRecords: boolean('audit_records').notNull().default(true),
  // Per usage period (see usagePeriodStart).
  monthlySpanQuota: bigint('monthly_span_quota', { mode: 'number' }),
  // Bytes; null uses the instance cap.
  maxIngestBytes: integer('max_ingest_bytes'),
  maxRetentionDays: integer('max_retention_days'),
  maxProjects: integer('max_projects'),
  maxMembers: integer('max_members'),
  maxPortals: integer('max_portals'),
  // Shortest first; null allows every period.
  reportRetention: reportRetention('report_retention').array(),
  // Anchors monthly usage periods; null uses calendar months.
  usagePeriodStart: timestamp('usage_period_start', { withTimezone: true }),
  usagePeriodEnd: timestamp('usage_period_end', { withTimezone: true }),
  // When set, ingest is refused with this reason.
  ingestBlockedReason: text('ingest_blocked_reason'),
  dateUpdated: timestamp('date_updated').notNull().defaultNow()
});

export const reportStatus = pgEnum('report_status', [
  'pending',
  'complete',
  'failed'
]);

// A summary comes from a template; an export is a record set view issued as a
// hashed CSV. Both share the same queue, retention, purge and verification.
export const reportKind = pgEnum('report_kind', ['summary', 'export']);

// Content lives in report_template_versions so each report points at exactly
// what produced it. Soft-deleted, since reports reference it.
export const reportTemplates = pgTable(
  'report_templates',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    project: uuid('project')
      .references(() => projects.id, { onDelete: 'cascade' })
      .notNull(),
    // Set when the template targets exactly one portal; report_template_portals
    // (or allPortals) is the source of truth.
    portal: uuid('portal').references(() => portalProjects.id, {
      onDelete: 'set null'
    }),
    // Every current and future portal of the project.
    allPortals: boolean('all_portals').notNull().default(false),
    name: text('name').notNull(),
    description: text('description'),
    currentVersion: integer('current_version').notNull().default(1),
    // previous_week runs Mondays, previous_month on the 1st; other periods
    // are on-demand only.
    scheduled: boolean('scheduled').notNull().default(false),
    // Only periods ending after this are sent, so enabling doesn't backfill.
    dateScheduled: timestamp('date_scheduled', { withTimezone: true }),
    // { portalMembers: boolean, teamMembers: userId[] }.
    recipients: jsonb('recipients').notNull().default({}),
    retention: reportRetention('retention').notNull().default('1y'),
    createdBy: uuid('created_by').references(() => users.id, {
      onDelete: 'set null'
    }),
    dateCreated: timestamp('date_created', { withTimezone: true })
      .notNull()
      .defaultNow(),
    dateUpdated: timestamp('date_updated', { withTimezone: true })
      .notNull()
      .defaultNow(),
    dateDeleted: timestamp('date_deleted', { withTimezone: true })
  },
  (t) => [
    index('report_templates_project_idx').on(t.project),
    index('report_templates_portal_idx').on(t.portal)
  ]
);

// Each portal gets its own report. None (without allPortals) means team-only.
export const reportTemplatePortals = pgTable(
  'report_template_portals',
  {
    template: uuid('template')
      .references(() => reportTemplates.id, { onDelete: 'cascade' })
      .notNull(),
    portal: uuid('portal')
      .references(() => portalProjects.id, { onDelete: 'cascade' })
      .notNull()
  },
  (t) => [
    primaryKey({ columns: [t.template, t.portal] }),
    index('report_template_portals_portal_idx').on(t.portal)
  ]
);

// Every save of a template, immutable once written.
export const reportTemplateVersions = pgTable(
  'report_template_versions',
  {
    template: uuid('template')
      .references(() => reportTemplates.id, { onDelete: 'cascade' })
      .notNull(),
    version: integer('version').notNull(),
    // TemplateDefinition.
    definition: jsonb('definition').notNull(),
    createdBy: uuid('created_by').references(() => users.id, {
      onDelete: 'set null'
    }),
    dateCreated: timestamp('date_created', { withTimezone: true })
      .notNull()
      .defaultNow()
  },
  (t) => [primaryKey({ columns: [t.template, t.version] })]
);

// An immutable report. Snapshot JSON and PDF live in S3, both hashed for
// verification; at expiry the files go but the row and hashes stay. Deleting
// one removes everything (db/src/deletions.ts).
export const reports = pgTable(
  'reports',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    project: uuid('project')
      .references(() => projects.id, { onDelete: 'cascade' })
      .notNull(),
    kind: reportKind('kind').notNull().default('summary'),
    // Null for exports.
    template: uuid('template').references(() => reportTemplates.id),
    templateVersion: integer('template_version'),
    // ExportDefinition (reports/src/engine/definition.ts).
    definition: jsonb('definition'),
    // Lets a re-roll flag exactly the reports it affects.
    recordSets: uuid('record_sets')
      .array()
      .notNull()
      .default(sql`'{}'::uuid[]`),
    // Copied from the template so re-scoping it never moves existing reports.
    portal: uuid('portal').references(() => portalProjects.id, {
      onDelete: 'cascade'
    }),
    // The report this one regenerated.
    supersedes: uuid('supersedes').references((): AnyPgColumn => reports.id, {
      onDelete: 'set null'
    }),
    status: reportStatus('status').notNull().default('pending'),
    // false: on demand, by triggeredBy or triggeredByApiKey.
    scheduled: boolean('scheduled').notNull(),
    triggeredBy: uuid('triggered_by').references(() => users.id, {
      onDelete: 'set null'
    }),
    triggeredByApiKey: uuid('triggered_by_api_key').references(
      (): AnyPgColumn => portalApiKeys.id,
      { onDelete: 'set null' }
    ),
    periodStart: timestamp('period_start', { withTimezone: true }).notNull(),
    periodEnd: timestamp('period_end', { withTimezone: true }).notNull(),
    timezone: text('timezone').notNull(),
    resolvedFilter: jsonb('resolved_filter').notNull(),
    // false: covers days not yet final; never reused as a previous period.
    final: boolean('final').notNull(),
    snapshotPath: text('snapshot_path'),
    // Printed on the PDF.
    snapshotHash: text('snapshot_hash'),
    pdfPath: text('pdf_path'),
    // Checked by the verify page.
    pdfHash: text('pdf_hash'),
    attentionCount: integer('attention_count'),
    errorMessage: text('error_message'),
    // Queue state (reports/src/generator/queue.ts). Claiming pushes
    // nextAttemptAt out as a lease.
    attempts: integer('attempts').notNull().default(0),
    nextAttemptAt: timestamp('next_attempt_at', { withTimezone: true }),
    // A later re-roll changed figures in the report's scope; the team can regenerate it.
    dateFiguresChanged: timestamp('date_figures_changed', {
      withTimezone: true
    }),
    // When its report_deliveries were queued.
    dateDeliveriesQueued: timestamp('date_deliveries_queued', {
      withTimezone: true
    }),
    dateCreated: timestamp('date_created', { withTimezone: true })
      .notNull()
      .defaultNow(),
    // Null: kept forever.
    dateExpires: timestamp('date_expires', { withTimezone: true }),
    // No longer set: deleted reports' rows go too. Kept, with deletedBy, until
    // no running version sets it; the purge job removes any that have it.
    dateDeleted: timestamp('date_deleted', { withTimezone: true }),
    deletedBy: uuid('deleted_by').references(() => users.id, {
      onDelete: 'set null'
    })
  },
  (t) => [
    foreignKey({
      name: 'reports_template_version_fk',
      columns: [t.template, t.templateVersion],
      foreignColumns: [
        reportTemplateVersions.template,
        reportTemplateVersions.version
      ]
    }),
    index('reports_project_date_idx').on(t.project, t.dateCreated),
    index('reports_template_period_idx').on(t.template, t.periodStart),
    index('reports_portal_date_idx').on(t.portal, t.dateCreated),
    index('reports_date_expires_idx').on(t.dateExpires),
    index('reports_pending_idx')
      .on(t.dateCreated)
      .where(sql`${t.status} = 'pending'`),
    uniqueIndex('reports_pdf_hash_unique').on(t.pdfHash),
    // Makes scheduler retries idempotent.
    uniqueIndex('reports_scheduled_period_unique')
      .on(
        t.template,
        t.periodStart,
        sql`coalesce(${t.portal}, '00000000-0000-0000-0000-000000000000'::uuid)`
      )
      .where(sql`${t.scheduled}`),
    index('reports_pending_kind_idx')
      .on(t.kind, t.dateCreated)
      .where(sql`${t.status} = 'pending'`),
    index('reports_record_sets_idx').using('gin', t.recordSets),
    check(
      'reports_summary_has_template',
      sql`${t.kind} = 'export' OR (${t.template} IS NOT NULL AND ${t.templateVersion} IS NOT NULL)`
    ),
    check(
      'reports_export_has_definition',
      sql`${t.kind} = 'summary' OR ${t.definition} IS NOT NULL`
    )
  ]
);

// Periods whose scheduled report was deleted, so it isn't generated and sent
// again.
export const reportScheduleSkips = pgTable(
  'report_schedule_skips',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    template: uuid('template')
      .references(() => reportTemplates.id, { onDelete: 'cascade' })
      .notNull(),
    portal: uuid('portal').references(() => portalProjects.id, {
      onDelete: 'cascade'
    }),
    periodStart: timestamp('period_start', { withTimezone: true }).notNull()
  },
  (t) => [
    index('report_schedule_skips_template_idx').on(t.template, t.periodStart),
    index('report_schedule_skips_portal_idx').on(t.portal)
  ]
);

// Stored files whose rows are gone (db/src/deletions.ts). No foreign keys, as
// it outlives what it's about.
export const pendingDeletions = pgTable('pending_deletions', {
  id: uuid('id').primaryKey().defaultRandom(),
  // A folder, ending in /, or a whole key.
  path: text('path').notNull().unique(),
  dateCreated: timestamp('date_created', { withTimezone: true })
    .notNull()
    .defaultNow()
});

// Extra report files (CSVs, trace manifests, traces), hashed into the
// snapshot. Hashes aren't unique: identical exports produce identical files.
export const reportFiles = pgTable(
  'report_files',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    report: uuid('report')
      .references(() => reports.id, { onDelete: 'cascade' })
      .notNull(),
    kind: text('kind').$type<'csv' | 'manifest' | 'traces'>().notNull(),
    // ReportRecords.id; null for a whole-report file.
    block: text('block'),
    path: text('path'),
    sha256: text('sha256').notNull(),
    bytes: bigint('bytes', { mode: 'number' }).notNull(),
    rows: integer('rows'),
    dateCreated: timestamp('date_created', { withTimezone: true })
      .notNull()
      .defaultNow()
  },
  (t) => [
    index('report_files_report_idx').on(t.report),
    index('report_files_sha256_idx').on(t.sha256)
  ]
);

// A kind of record extracted from traces ("Quoted plans"). Definition lives
// in record_set_versions.
export const recordSets = pgTable(
  'record_sets',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    project: uuid('project')
      .references(() => projects.id, { onDelete: 'cascade' })
      .notNull(),
    name: text('name').notNull(),
    currentVersion: integer('current_version').notNull().default(1),
    // Denormalised for purge.
    retention: text('retention')
      .$type<'30d' | '90d' | '1y' | '2y'>()
      .notNull()
      .default('2y'),
    // Re-extraction pending from rebuildFrom (db/src/records.ts).
    rebuildAt: timestamp('rebuild_at', { withTimezone: true }),
    rebuildFrom: date('rebuild_from'),
    createdBy: uuid('created_by').references(() => users.id, {
      onDelete: 'set null'
    }),
    dateCreated: timestamp('date_created', { withTimezone: true })
      .notNull()
      .defaultNow(),
    dateUpdated: timestamp('date_updated', { withTimezone: true })
      .notNull()
      .defaultNow(),
    // Hidden at once; purgeDeletedRecordSets removes records in batches.
    dateDeleted: timestamp('date_deleted', { withTimezone: true })
  },
  (t) => [
    uniqueIndex('record_sets_project_name_unique')
      .on(t.project, t.name)
      .where(sql`${t.dateDeleted} IS NULL`),
    index('record_sets_created_by_idx').on(t.createdBy)
  ]
);

// Immutable; each record is stamped with the version that extracted it.
export const recordSetVersions = pgTable(
  'record_set_versions',
  {
    recordSet: uuid('record_set')
      .references(() => recordSets.id, { onDelete: 'cascade' })
      .notNull(),
    version: integer('version').notNull(),
    // RecordSetDefinition.
    definition: jsonb('definition').notNull(),
    createdBy: uuid('created_by').references(() => users.id, {
      onDelete: 'set null'
    }),
    dateCreated: timestamp('date_created', { withTimezone: true })
      .notNull()
      .defaultNow()
  },
  (t) => [
    primaryKey({ columns: [t.recordSet, t.version] }),
    index('record_set_versions_created_by_idx').on(t.createdBy)
  ]
);

// One record: a trace, or a child of a group span. No FK, so it outlives the
// trace. Partitioned by month on `date` in the migration (drizzle-kit can't
// declare it); see ensureRecordPartitions.
export const traceRecords = pgTable(
  'trace_records',
  {
    project: uuid('project')
      .references(() => projects.id, { onDelete: 'cascade' })
      .notNull(),
    recordSet: uuid('record_set')
      .references(() => recordSets.id, { onDelete: 'cascade' })
      .notNull(),
    recordSetVersion: integer('record_set_version').notNull(),
    trace: uuid('trace').notNull(),
    // Null for trace-grain records.
    childOrder: integer('child_order'),
    // 1-based display position; childOrder is the key.
    item: integer('item'),
    // See traceDays.
    date: date('date').notNull(),
    dateCreated: timestamp('date_created', { withTimezone: true }).notNull(),
    name: text('name').notNull(),
    environment: text('environment'),
    status: text('status'),
    // For applying portal filters at read time.
    metadata: jsonb('metadata'),
    // { [fieldKey]: value }; decimals as exact strings.
    values: jsonb('values').notNull(),
    // { [fieldKey]: problem } for values missing, ambiguous or unreadable.
    problems: jsonb('problems'),
    // [{ status, reason, public }].
    alerts: jsonb('alerts'),
    // Fields taken from spans portals can't see.
    privateFields: text('private_fields')
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    // Whether a portal sees the child span itself.
    childPublic: boolean('child_public').notNull().default(true)
  },
  (t) => [
    unique('trace_records_unique')
      .on(t.recordSet, t.date, t.trace, t.childOrder)
      .nullsNotDistinct(),
    // The explorer's default order (views.ts).
    index('trace_records_newest_idx').on(
      t.project,
      t.recordSet,
      t.dateCreated.desc(),
      t.trace.desc(),
      t.childOrder.asc().nullsLast()
    ),
    index('trace_records_trace_idx').on(t.trace),
    // Lets portal visibility checks use index probes.
    index('trace_records_name_idx').on(t.recordSet, t.name),
    index('trace_records_metadata_idx').using(
      'gin',
      t.metadata.op('jsonb_path_ops')
    )
  ]
);

// Traces archived to S3 for record sets (db/src/archive.ts): each row points
// at a gzip member in a day bundle. No FK, so it outlives the trace.
export const traceArchive = pgTable(
  'trace_archive',
  {
    trace: uuid('trace').primaryKey(),
    project: uuid('project')
      .references(() => projects.id, { onDelete: 'cascade' })
      .notNull(),
    date: date('date').notNull(),
    // Matched against record set scopes by refreshArchiveExpiry.
    name: text('name').notNull(),
    environment: text('environment'),
    objectKey: text('object_key').notNull(),
    offset: bigint('offset', { mode: 'number' }).notNull(),
    length: integer('length').notNull(),
    // Of the canonical JSON, before gzip.
    sha256: text('sha256').notNull(),
    dateArchived: timestamp('date_archived', { withTimezone: true })
      .notNull()
      .defaultNow(),
    dateExpires: timestamp('date_expires', { withTimezone: true }).notNull(),
    // Purge rewrites the bundle without it, then deletes the row.
    dateErased: timestamp('date_erased', { withTimezone: true })
  },
  (t) => [
    index('trace_archive_project_date_idx').on(t.project, t.date),
    index('trace_archive_date_expires_idx').on(t.dateExpires),
    index('trace_archive_object_key_idx').on(t.objectKey)
  ]
);

// A purge of an environment's data: the confirmation code, the job
// (db/src/environmentPurge.ts), and afterwards the audit record.
export const environmentPurges = pgTable(
  'environment_purges',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    project: uuid('project')
      .references(() => projects.id, { onDelete: 'cascade' })
      .notNull(),
    environment: text('environment').notNull(),
    requestedBy: uuid('requested_by').references(() => users.id, {
      onDelete: 'set null'
    }),
    // Survives account deletion.
    requestedByEmail: text('requested_by_email').notNull(),
    // Hashed with the row id.
    codeHash: text('code_hash').notNull(),
    codeAttempts: integer('code_attempts').notNull().default(0),
    dateCreated: timestamp('date_created', { withTimezone: true })
      .notNull()
      .defaultNow(),
    dateCodeExpires: timestamp('date_code_expires', {
      withTimezone: true
    }).notNull(),
    // Traces received after this are kept.
    dateConfirmed: timestamp('date_confirmed', { withTimezone: true }),
    // Lease for the running task.
    leaseUntil: timestamp('lease_until', { withTimezone: true }),
    lastError: text('last_error'),
    tracesDeleted: bigint('traces_deleted', { mode: 'number' })
      .notNull()
      .default(0),
    recordsDeleted: bigint('records_deleted', { mode: 'number' })
      .notNull()
      .default(0),
    dateCompleted: timestamp('date_completed', { withTimezone: true })
  },
  (t) => [
    index('environment_purges_project_date_idx').on(t.project, t.dateCreated),
    index('environment_purges_requested_by_idx').on(t.requestedBy),
    // One purge of an environment running at a time.
    uniqueIndex('environment_purges_running_unique')
      .on(t.project, t.environment)
      .where(
        sql`${t.dateConfirmed} IS NOT NULL AND ${t.dateCompleted} IS NULL`
      ),
    index('environment_purges_running_idx')
      .on(t.dateConfirmed)
      .where(sql`${t.dateConfirmed} IS NOT NULL AND ${t.dateCompleted} IS NULL`)
  ]
);

// A button on a metadata value that loads the full record from the team's
// own system. {value} in `url` is substituted. `fetch` calls it from the
// browser with a signed token (lookupTokens.ts); `link` opens a new tab.
// `otherKeys` are sent too, and must all be present on the trace.
// projectLookupUrls overrides `url` per environment.
export const projectLookups = pgTable(
  'project_lookups',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    project: uuid('project')
      .references(() => projects.id, { onDelete: 'cascade' })
      .notNull(),
    kind: text('kind').$type<'fetch' | 'link'>().notNull(),
    label: text('label').notNull(),
    metadataKey: text('metadata_key').notNull(),
    otherKeys: text('other_keys')
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    url: text('url').notNull(),
    portalVisible: boolean('portal_visible').notNull().default(false),
    createdBy: uuid('created_by').references(() => users.id, {
      onDelete: 'set null'
    }),
    dateCreated: timestamp('date_created', { withTimezone: true })
      .notNull()
      .defaultNow(),
    dateUpdated: timestamp('date_updated', { withTimezone: true })
      .notNull()
      .defaultNow()
  },
  (t) => [
    uniqueIndex('project_lookups_project_key_unique').on(
      t.project,
      t.metadataKey
    ),
    index('project_lookups_created_by_idx').on(t.createdBy),
    check('project_lookups_kind_check', sql`${t.kind} IN ('fetch', 'link')`)
  ]
);

// A per-environment lookup URL, with its own token audience (rlk_<id>).
export const projectLookupUrls = pgTable(
  'project_lookup_urls',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    lookup: uuid('lookup')
      .references(() => projectLookups.id, { onDelete: 'cascade' })
      .notNull(),
    environment: text('environment').notNull(),
    url: text('url').notNull(),
    dateCreated: timestamp('date_created', { withTimezone: true })
      .notNull()
      .defaultNow(),
    dateUpdated: timestamp('date_updated', { withTimezone: true })
      .notNull()
      .defaultNow()
  },
  (t) => [
    uniqueIndex('project_lookup_urls_lookup_environment_unique').on(
      t.lookup,
      t.environment
    )
  ]
);

// A saved explorer view; owner null means shared with the whole portal.
export const portalViews = pgTable(
  'portal_views',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    project: uuid('project')
      .references(() => projects.id, { onDelete: 'cascade' })
      .notNull(),
    portal: uuid('portal')
      .references(() => portalProjects.id, { onDelete: 'cascade' })
      .notNull(),
    owner: uuid('owner').references(() => users.id, { onDelete: 'cascade' }),
    recordSet: uuid('record_set')
      .references(() => recordSets.id, { onDelete: 'cascade' })
      .notNull(),
    name: text('name').notNull(),
    // View.
    view: jsonb('view').notNull(),
    dateCreated: timestamp('date_created', { withTimezone: true })
      .notNull()
      .defaultNow(),
    dateUpdated: timestamp('date_updated', { withTimezone: true })
      .notNull()
      .defaultNow()
  },
  (t) => [
    index('portal_views_portal_idx').on(t.portal),
    index('portal_views_owner_idx').on(t.owner),
    index('portal_views_record_set_idx').on(t.recordSet)
  ]
);

export const reportDeliveryStatus = pgEnum('report_delivery_status', [
  'pending',
  'sent',
  'failed'
]);

// Scheduled report emails, one per recipient. Sent by the API
// (services/reportDeliveries.ts) because the report worker may have no
// internet access.
export const reportDeliveries = pgTable(
  'report_deliveries',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    report: uuid('report')
      .references(() => reports.id, { onDelete: 'cascade' })
      .notNull(),
    audience: text('audience').notNull(), // 'team' | 'portal'
    user: uuid('user').references(() => users.id, { onDelete: 'cascade' }),
    email: text('email').notNull(),
    payload: jsonb('payload').notNull(),
    status: reportDeliveryStatus('status').notNull().default('pending'),
    attempts: integer('attempts').notNull().default(0),
    // Also the claim lease.
    nextAttemptAt: timestamp('next_attempt_at', { withTimezone: true }),
    errorMessage: text('error_message'),
    dateSent: timestamp('date_sent', { withTimezone: true }),
    dateCreated: timestamp('date_created', { withTimezone: true })
      .notNull()
      .defaultNow()
  },
  (t) => [
    uniqueIndex('report_deliveries_unique').on(t.report, t.email),
    index('report_deliveries_pending_idx')
      .on(t.dateCreated)
      .where(sql`${t.status} = 'pending'`)
  ]
);

export const reportLabelKind = pgEnum('report_label_kind', [
  'workflow',
  'reason'
]);

// Display names for workflows and error reasons. portal = null is the
// project default; a portal row overrides it.
export const reportLabels = pgTable(
  'report_labels',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    project: uuid('project')
      .references(() => projects.id, { onDelete: 'cascade' })
      .notNull(),
    portal: uuid('portal').references(() => portalProjects.id, {
      onDelete: 'cascade'
    }),
    kind: reportLabelKind('kind').notNull(),
    raw: text('raw').notNull(),
    label: text('label').notNull()
  },
  (t) => [
    unique('report_labels_unique')
      .on(t.project, t.portal, t.kind, t.raw)
      .nullsNotDistinct()
  ]
);

export const usersRelations = relations(users, ({ many }) => ({
  ownedTeams: many(teams),
  teamMembers: many(teamMembers)
}));

export const teamsRelations = relations(teams, ({ one, many }) => ({
  owner: one(users, { fields: [teams.owner], references: [users.id] }),
  members: many(teamMembers),
  projects: many(projects),
  portals: many(portals),
  usageRecords: many(usageRecords)
}));

export const usageRecordsRelations = relations(usageRecords, ({ one }) => ({
  team: one(teams, { fields: [usageRecords.team], references: [teams.id] })
}));

export const teamMembersRelations = relations(teamMembers, ({ one }) => ({
  team: one(teams, { fields: [teamMembers.team], references: [teams.id] }),
  user: one(users, { fields: [teamMembers.user], references: [users.id] })
}));

export const projectsRelations = relations(projects, ({ one, many }) => ({
  team: one(teams, { fields: [projects.team], references: [teams.id] }),
  apiKeys: many(apiKeys),
  traces: many(traces),
  sandboxTraces: many(sandboxTraces),
  portalProjects: many(portalProjects),
  ingestFailures: many(ingestFailures)
}));

export const portalsRelations = relations(portals, ({ one, many }) => ({
  team: one(teams, { fields: [portals.team], references: [teams.id] }),
  projects: many(portalProjects),
  members: many(portalMembers),
  invitations: many(portalInvitations)
}));

export const portalProjectsRelations = relations(portalProjects, ({ one }) => ({
  portal: one(portals, {
    fields: [portalProjects.portal],
    references: [portals.id]
  }),
  project: one(projects, {
    fields: [portalProjects.project],
    references: [projects.id]
  })
}));

export const apiKeysRelations = relations(apiKeys, ({ one }) => ({
  project: one(projects, {
    fields: [apiKeys.project],
    references: [projects.id]
  })
}));

export const tracesRelations = relations(traces, ({ one, many }) => ({
  project: one(projects, {
    fields: [traces.project],
    references: [projects.id]
  }),
  spans: many(spans)
}));

export const spansRelations = relations(spans, ({ one }) => ({
  trace: one(traces, { fields: [spans.trace], references: [traces.id] })
}));

export const sandboxTracesRelations = relations(
  sandboxTraces,
  ({ one, many }) => ({
    project: one(projects, {
      fields: [sandboxTraces.project],
      references: [projects.id]
    }),
    spans: many(sandboxSpans)
  })
);

export const sandboxSpansRelations = relations(sandboxSpans, ({ one }) => ({
  trace: one(sandboxTraces, {
    fields: [sandboxSpans.trace],
    references: [sandboxTraces.id]
  })
}));

export const invitationsRelations = relations(invitations, ({ one }) => ({
  team: one(teams, { fields: [invitations.team], references: [teams.id] }),
  invitedBy: one(users, {
    fields: [invitations.invitedBy],
    references: [users.id]
  })
}));

export const portalMembersRelations = relations(portalMembers, ({ one }) => ({
  user: one(users, {
    fields: [portalMembers.user],
    references: [users.id]
  }),
  portal: one(portals, {
    fields: [portalMembers.portal],
    references: [portals.id]
  })
}));

export const portalInvitationsRelations = relations(
  portalInvitations,
  ({ one }) => ({
    invitedBy: one(users, {
      fields: [portalInvitations.invitedBy],
      references: [users.id]
    }),
    portal: one(portals, {
      fields: [portalInvitations.portal],
      references: [portals.id]
    })
  })
);

export const ingestFailuresRelations = relations(ingestFailures, ({ one }) => ({
  project: one(projects, {
    fields: [ingestFailures.project],
    references: [projects.id]
  })
}));

// The same alert recurring: one row per project, environment, workflow, level
// and alert key. Kind 'ingest' is for a workflow whose traces are being
// rejected. Outlives its traces. See docs/alerts.md.
export const issues = pgTable(
  'issues',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    project: uuid('project')
      .references(() => projects.id, { onDelete: 'cascade' })
      .notNull(),
    // Hash of what identifies it: the parts can be too long to index together.
    fingerprint: text('fingerprint').notNull(),
    kind: text('kind').$type<'alert' | 'ingest'>().notNull().default('alert'),
    environment: text('environment'),
    // The workflow (trace name).
    name: text('name').notNull(),
    level: text('level').$type<'warn' | 'error'>().notNull(),
    // As last seen: it can change while the alert's key stays the same.
    label: text('label').notNull(),
    status: text('status')
      .$type<'open' | 'resolved' | 'muted'>()
      .notNull()
      .default('open'),
    runCount: integer('run_count').notNull().default(1),
    firstSeen: timestamp('first_seen', { withTimezone: true }).notNull(),
    lastSeen: timestamp('last_seen', { withTimezone: true }).notNull(),
    // When someone last changed its status.
    dateActioned: timestamp('date_actioned', { withTimezone: true }),
    // When it happened again after being resolved, until its status is changed.
    dateReopened: timestamp('date_reopened', { withTimezone: true })
  },
  (t) => [
    uniqueIndex('issues_project_fingerprint_unique').on(
      t.project,
      t.fingerprint
    ),
    // Leaves out lastSeen, which every run updates: indexing it would make each
    // of those rewrite every index (no HOT updates).
    index('issues_project_status_idx').on(t.project, t.status),
    check('issues_kind_check', sql`${t.kind} IN ('alert', 'ingest')`),
    check('issues_level_check', sql`${t.level} IN ('warn', 'error')`),
    check(
      'issues_status_check',
      sql`${t.status} IN ('open', 'resolved', 'muted')`
    )
  ]
);

// What's happened to an issue besides its runs, and what people said about it.
export const issueEvents = pgTable(
  'issue_events',
  {
    id: bigint('id', { mode: 'number' })
      .primaryKey()
      .generatedAlwaysAsIdentity(),
    issue: uuid('issue')
      .references(() => issues.id, { onDelete: 'cascade' })
      .notNull(),
    // 'recurred' reopens a resolved issue by itself; the rest are by people.
    type: text('type')
      .$type<
        'commented' | 'resolved' | 'muted' | 'unmuted' | 'reopened' | 'recurred'
      >()
      .notNull(),
    // Null if it recurred, or once their account is gone.
    author: uuid('author').references(() => users.id, { onDelete: 'set null' }),
    body: text('body'),
    dateCreated: timestamp('date_created', { withTimezone: true })
      .notNull()
      .defaultNow()
  },
  (t) => [
    index('issue_events_issue_idx').on(t.issue, t.dateCreated),
    check(
      'issue_events_type_check',
      sql`${t.type} IN ('commented', 'resolved', 'muted', 'unmuted', 'reopened', 'recurred')`
    ),
    check(
      'issue_events_body_check',
      sql`(${t.type} = 'commented') = (${t.body} IS NOT NULL)`
    )
  ]
);

// Each run an issue affected. Rejected traces have no trace to point at.
export const issueRuns = pgTable(
  'issue_runs',
  {
    id: bigint('id', { mode: 'number' })
      .primaryKey()
      .generatedAlwaysAsIdentity(),
    issue: uuid('issue')
      .references(() => issues.id, { onDelete: 'cascade' })
      .notNull(),
    trace: uuid('trace').references(() => traces.id, { onDelete: 'cascade' }),
    // Why the run is news, or null if the issue was already ongoing.
    reason: text('reason').$type<'new' | 'reopened' | 'returned'>(),
    // Not yet considered for an email.
    pending: boolean('pending').notNull().default(false),
    dateCreated: timestamp('date_created', { withTimezone: true }).notNull()
  },
  (t) => [
    index('issue_runs_issue_idx').on(t.issue, t.dateCreated),
    // Trace first, so it also serves deleting a trace.
    uniqueIndex('issue_runs_trace_issue_unique').on(t.trace, t.issue),
    index('issue_runs_pending_idx')
      .on(t.issue)
      .where(sql`${t.pending}`),
    check(
      'issue_runs_reason_check',
      sql`${t.reason} IN ('new', 'reopened', 'returned')`
    )
  ]
);

// Which issues are emailed about, to its alertRuleRecipients. Null environments
// or workflows means all.
export const alertRules = pgTable(
  'alert_rules',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    project: uuid('project')
      .references(() => projects.id, { onDelete: 'cascade' })
      .notNull(),
    // 'warn' includes errors.
    level: text('level').$type<'warn' | 'error'>().notNull(),
    environments: text('environments').array(),
    workflows: text('workflows').array(),
    // 'new': when an issue starts, or comes back. 'every': every affected run.
    frequency: text('frequency').$type<'new' | 'every'>().notNull(),
    dateCreated: timestamp('date_created', { withTimezone: true })
      .notNull()
      .defaultNow(),
    dateUpdated: timestamp('date_updated', { withTimezone: true })
      .notNull()
      .defaultNow()
  },
  (t) => [
    index('alert_rules_project_idx').on(t.project),
    check('alert_rules_level_check', sql`${t.level} IN ('warn', 'error')`),
    check(
      'alert_rules_frequency_check',
      sql`${t.frequency} IN ('new', 'every')`
    ),
    // An empty list would match nothing.
    check(
      'alert_rules_environments_check',
      sql`cardinality(${t.environments}) > 0`
    ),
    check('alert_rules_workflows_check', sql`cardinality(${t.workflows}) > 0`)
  ]
);

// Anyone who has left the team is skipped when emails are queued.
export const alertRuleRecipients = pgTable(
  'alert_rule_recipients',
  {
    rule: uuid('rule')
      .references(() => alertRules.id, { onDelete: 'cascade' })
      .notNull(),
    user: uuid('user')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull()
  },
  (t) => [
    primaryKey({ columns: [t.rule, t.user] }),
    index('alert_rule_recipients_user_idx').on(t.user)
  ]
);

// Alert emails, one per recipient. Sent as report_deliveries are
// (api/src/services/emailOutbox.ts), which relies on the shared columns.
export const alertEmails = pgTable(
  'alert_emails',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    project: uuid('project')
      .references(() => projects.id, { onDelete: 'cascade' })
      .notNull(),
    user: uuid('user')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    email: text('email').notNull(),
    payload: jsonb('payload').notNull(),
    status: reportDeliveryStatus('status').notNull().default('pending'),
    attempts: integer('attempts').notNull().default(0),
    // Also the claim lease.
    nextAttemptAt: timestamp('next_attempt_at', { withTimezone: true }),
    errorMessage: text('error_message'),
    dateSent: timestamp('date_sent', { withTimezone: true }),
    dateCreated: timestamp('date_created', { withTimezone: true })
      .notNull()
      .defaultNow()
  },
  (t) => [
    index('alert_emails_project_idx').on(t.project, t.dateCreated),
    index('alert_emails_pending_idx')
      .on(t.dateCreated)
      .where(sql`${t.status} = 'pending'`)
  ]
);
