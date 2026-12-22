// With no plugins, every hook is a no-op.
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import type { Express } from 'express';
import type { Db, Feature, ReportRetention } from 'db';

import logger from '@/services/logger';
import type {
  AccountDeletionBlocker,
  ApiPlugin,
  ApiPluginFactory,
  Limit,
  Operator,
  PluginContext,
  PluginTeam
} from './types';

export type * from './types';

let plugins: readonly ApiPlugin[] = [];

export function setPlugins(list: readonly ApiPlugin[]): void {
  plugins = list;
}

export function getPlugins(): readonly ApiPlugin[] {
  return plugins;
}

// Paths (relative to the working directory, or absolute) or package names.
export function pluginSpecifiers(value: string | undefined): string[] {
  return (value ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
    .map((s) =>
      s.startsWith('.') || path.isAbsolute(s)
        ? pathToFileURL(path.resolve(process.cwd(), s)).href
        : s
    );
}

export async function loadPlugins(
  specifiers: string[],
  context: PluginContext
): Promise<readonly ApiPlugin[]> {
  const loaded: ApiPlugin[] = [];
  for (const specifier of specifiers) {
    const mod = (await import(specifier)) as { default?: ApiPluginFactory };
    if (typeof mod.default !== 'function') {
      throw new Error(`Plugin ${specifier} has no default export to call`);
    }
    const plugin = await mod.default(context);
    loaded.push(plugin);
    logger.info('Loaded plugin', { plugin: plugin.name, specifier });
  }
  setPlugins(loaded);
  return loaded;
}

export function getOperator(): Operator | null {
  return plugins.find((p) => p.operator)?.operator ?? null;
}

export function mountRawRoutes(app: Express): void {
  for (const p of plugins) {
    for (const { path: at, router } of p.rawRoutes ?? []) {
      app.use(at, router);
    }
  }
}

export function mountRoutes(app: Express): void {
  for (const p of plugins) {
    for (const { path: at, router } of p.routes ?? []) {
      app.use(at, router);
    }
  }
}

export async function onTeamCreated(tx: Db, team: PluginTeam): Promise<void> {
  for (const p of plugins) {
    await p.onTeamCreated?.(tx, team);
  }
}

export async function beforeTeamCreated(userId: string): Promise<void> {
  for (const p of plugins) {
    await p.beforeTeamCreated?.(userId);
  }
}

export async function beforeTeamDeleted(team: PluginTeam): Promise<void> {
  for (const p of plugins) {
    await p.beforeTeamDeleted?.(team);
  }
}

export async function beforeOwnershipTransfer(
  team: PluginTeam,
  newOwnerId: string
): Promise<void> {
  for (const p of plugins) {
    await p.beforeOwnershipTransfer?.(team, newOwnerId);
  }
}

// Best-effort: the transfer has already happened.
export async function afterOwnershipTransfer(
  team: PluginTeam,
  newOwnerId: string
): Promise<void> {
  for (const p of plugins) {
    try {
      await p.afterOwnershipTransfer?.(team, newOwnerId);
    } catch (err) {
      logger.warn('A plugin failed after an ownership transfer', {
        plugin: p.name,
        teamId: team.id,
        err
      });
    }
  }
}

export async function accountDeletionBlockers(
  userId: string,
  ownedTeams: PluginTeam[]
): Promise<AccountDeletionBlocker[]> {
  const all: AccountDeletionBlocker[] = [];
  for (const p of plugins) {
    all.push(
      ...((await p.accountDeletionBlockers?.(userId, ownedTeams)) ?? [])
    );
  }
  return all;
}

export async function resolveAccountDeletion(
  userId: string,
  teamIds: string[]
): Promise<void> {
  if (teamIds.length === 0) {
    return;
  }
  for (const p of plugins) {
    await p.resolveAccountDeletion?.(userId, teamIds);
  }
}

function pluginMessage(
  pick: (m: NonNullable<ApiPlugin['messages']>) => string | undefined
): string | undefined {
  for (const p of plugins) {
    const message = p.messages && pick(p.messages);
    if (message) {
      return message;
    }
  }
  return undefined;
}

const FEATURE_NAMES: Record<Feature, string> = {
  portals: 'client portals',
  mcp: 'the MCP connector',
  reports: 'reports',
  reportScheduling: 'scheduled reports',
  auditRecords: 'records'
};

export function featureUnavailableMessage(feature: Feature): string {
  return (
    pluginMessage((m) => m.featureUnavailable?.(feature)) ??
    `Your team doesn't have ${FEATURE_NAMES[feature]}.`
  );
}

export function reportRetentionUnavailableMessage(
  retention: ReportRetention
): string {
  return (
    pluginMessage((m) => m.reportRetentionUnavailable?.(retention)) ??
    "Your team can't keep reports for that long."
  );
}

const LIMIT_NOUNS: Record<Limit, [string, string]> = {
  projects: ['project', 'projects'],
  members: ['member', 'members'],
  portals: ['client portal', 'client portals']
};

export function limitReachedMessage(limit: Limit, max: number): string {
  const [one, many] = LIMIT_NOUNS[limit];
  return (
    pluginMessage((m) => m.limitReached?.(limit, max)) ??
    (max === 0
      ? `Your team can't have ${many}.`
      : `Your team can have up to ${max} ${max === 1 ? one : many}.`)
  );
}

// Null when no plugin serves the hostname.
export async function teamForPortalHostname(
  hostname: string
): Promise<{ teamSlug: string } | null> {
  const normalised = hostname.toLowerCase();
  for (const p of plugins) {
    const team = await p.portalHosts?.teamForHostname(normalised);
    if (team) {
      return team;
    }
  }
  return null;
}

// Null keeps <team>.PORTAL_ROOT_DOMAIN.
export async function portalHostnameForTeam(
  teamSlug: string
): Promise<string | null> {
  for (const p of plugins) {
    const hostname = await p.portalHosts?.hostnameForTeam(teamSlug);
    if (hostname) {
      return hostname;
    }
  }
  return null;
}

// Returns a stop function.
export function startPluginJobs(): () => void {
  const timers: NodeJS.Timeout[] = [];
  for (const p of plugins) {
    for (const job of p.jobs ?? []) {
      const run = () => {
        job.run().catch((err) => {
          logger.error('A plugin job failed', {
            plugin: p.name,
            job: job.name,
            err
          });
        });
      };
      run();
      const timer = setInterval(run, job.intervalMs);
      timer.unref();
      timers.push(timer);
    }
  }
  return () => timers.forEach(clearInterval);
}
