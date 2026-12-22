import installed from 'virtual:recount-plugins';

import type { DashboardPlugin, Operator, UnavailableLink } from './types';

export type * from './types';

let plugins: DashboardPlugin[] = installed;

export function getPlugins(): DashboardPlugin[] {
  return plugins;
}

// For tests.
export function setPlugins(next: DashboardPlugin[]) {
  plugins = next;
}

export function unavailableLink(teamSlug: string): UnavailableLink | null {
  for (const plugin of plugins) {
    const link = plugin.unavailableLink?.(teamSlug);
    if (link) {
      return link;
    }
  }
  return null;
}

export function getOperator(): Operator | null {
  return plugins.find((p) => p.operator)?.operator ?? null;
}
