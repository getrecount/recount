// The API's plugin interface. Without plugins, every team is entitled to
// everything; plugins loaded via RECOUNT_PLUGINS get the hooks below.
//
// Plugins compile separately, so use only relative imports of modules that
// don't themselves import `@/`.
import type { RequestHandler, Router } from 'express';
import type { Db, Entitlements, Feature, ReportRetention } from 'db';

import type ApiError from '../ApiError';
import type { UsagePeriod } from '../services/usagePeriod';

export type PluginTeam = {
  id: string;
  slug: string;
  name: string;
  owner: string;
};

export type Limit = 'projects' | 'members' | 'portals';

// Blocks deleting an account on a team it owns. With a `resolution`, the
// plugin can clear it via resolveAccountDeletion if the user agrees; without
// one, the user must deal with it first.
export type AccountDeletionBlocker = {
  team: string;
  message: string;
  resolution?: string;
};

type Mount = { path: string; router: Router | RequestHandler };

export type PluginJob = {
  name: string;
  // Also runs once at startup.
  intervalMs: number;
  run(): Promise<void>;
};

// Who runs this instance, named in email footers.
export type Operator = {
  name: string;
  supportEmail: string;
};

export type ApiPlugin = {
  name: string;

  // The first plugin's is used.
  operator?: Operator;

  // Mounted before the JSON body parser, e.g. for signed webhooks.
  rawRoutes?: Mount[];
  // Each route brings its own auth (context.middleware).
  routes?: Mount[];

  // Runs in the team-creating transaction.
  onTeamCreated?(tx: Db, team: PluginTeam): Promise<void>;
  // Throw an ApiError to refuse.
  beforeTeamCreated?(userId: string): Promise<void>;
  // A throw stops the deletion.
  beforeTeamDeleted?(team: PluginTeam): Promise<void>;

  // Throw an ApiError to refuse.
  beforeOwnershipTransfer?(team: PluginTeam, newOwnerId: string): Promise<void>;
  // Best-effort: a throw is logged, not propagated.
  afterOwnershipTransfer?(team: PluginTeam, newOwnerId: string): Promise<void>;

  accountDeletionBlockers?(
    userId: string,
    ownedTeams: PluginTeam[]
  ): Promise<AccountDeletionBlocker[]>;
  resolveAccountDeletion?(userId: string, teamIds: string[]): Promise<void>;

  // Replace the core's feature/limit error messages; undefined keeps the core's.
  messages?: {
    featureUnavailable?(feature: Feature): string | undefined;
    reportRetentionUnavailable?(retention: ReportRetention): string | undefined;
    limitReached?(limit: Limit, max: number): string | undefined;
  };

  // Run on every API task.
  jobs?: PluginJob[];

  // Portal hosts beyond <team>.PORTAL_ROOT_DOMAIN.
  // The first plugin with an answer wins.
  portalHosts?: {
    // The team a hostname (lowercased) serves, for portal routing, CORS and
    // sessions. Asked on every request from a host Recount doesn't
    // recognise, so cache it.
    teamForHostname(hostname: string): Promise<{ teamSlug: string } | null>;
    // Where the team's portals are linked to, in emails, invitations and
    // portal lists. Null keeps <team>.PORTAL_ROOT_DOMAIN.
    hostnameForTeam(teamSlug: string): Promise<string | null>;
  };

  // For other plugins, keyed by the name of the plugin that reads them. The
  // core never looks inside.
  extensions?: Record<string, unknown>;
};

export type PluginLogger = {
  info(message: string, meta?: Record<string, unknown>): void;
  warn(message: string, meta?: Record<string, unknown>): void;
  error(message: string, meta?: Record<string, unknown>): void;
};

type Queries = Pick<Db, 'select'>;

// An ApiError thrown from a plugin route or hook is answered like the API's own.
export type PluginContext = {
  db: Db;
  logger: PluginLogger;
  ApiError: typeof ApiError;
  dashboardUrl: string;
  // Portals are served under <team>.<this>. Unset locally.
  portalRootDomain: string | undefined;
  middleware: {
    // Sets req.recountUser.
    authUser: RequestHandler;
    // After authUser: sets req.recountTeam and req.recountTeamRole from :teamSlug.
    loadTeam: RequestHandler;
    rateLimit(options: { windowMs: number; max: number }): RequestHandler;
  };
  success(data: unknown): { data: unknown };
  // Every loaded plugin, this one included. Only complete once all have
  // loaded, so call it from a route, hook or job, not the factory.
  plugins(): readonly ApiPlugin[];
  entitlements: {
    get(teamId: string): Promise<Entitlements>;
    set(db: Db, teamId: string, entitlements: Entitlements): Promise<void>;
  };
  // The month of the given period that `now` falls in.
  usagePeriod(
    period: { currentPeriodStart: Date; currentPeriodEnd: Date },
    now?: Date
  ): UsagePeriod;
  teams: {
    ownerEmail(ownerId: string): Promise<string>;
    // Includes the owner and pending invitations.
    countMembers(teamId: string): Promise<number>;
  };
  projects: {
    count(teamId: string): Promise<number>;
  };
  portals: {
    count(teamId: string, q?: Queries): Promise<number>;
    countMembers(teamId: string, q?: Queries): Promise<number>;
    // Runs fn under the team's portal lock (also taken by portal creation).
    withLock<T>(teamId: string, fn: (tx: Db) => Promise<T>): Promise<T>;
  };
  // Runs fn holding a Postgres session advisory lock on a connection of its
  // own, so no transaction stays open across slow external calls. Skips fn
  // and returns false if the lock is taken.
  withSessionLock(key: string, fn: () => Promise<void>): Promise<boolean>;
};

// A plugin module's default export.
export type ApiPluginFactory = (
  context: PluginContext
) => ApiPlugin | Promise<ApiPlugin>;
