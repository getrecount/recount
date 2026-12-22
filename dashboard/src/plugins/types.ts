// Plugins are chosen at build time (RECOUNT_DASHBOARD_PLUGINS); each default-
// exports a DashboardPlugin. Without any, every team has every feature.
// Plugins import from 'dashboard/plugin' only, never the dashboard's modules.
import type { ComponentType, FunctionComponent } from 'react';

import type { Team } from '@/types/team';

// Shown where a team lacks a feature or has reached a limit.
export type UnavailableLink = { label: string; to: string };

// A page of the signed-in app, beside the core's.
export type PluginPage = {
  // Start it with '-/' so it can't be taken for a team's slug, e.g. '-/things'
  // or '-/things/$thingId' (read with useParams).
  path: string;
  component: FunctionComponent;
  // Parses the page's search params.
  validateSearch?: (search: Record<string, unknown>) => Record<string, unknown>;
};

export type AccountMenuItemProps = {
  // The menu's own item styling.
  className: string;
  // Call when the item is chosen.
  onClose: () => void;
};

export type OperatorLink = { label: string; href: string };

// Who runs this Recount. Without one, the dashboard names no one.
export type Operator = {
  // Shown in the copyright lines.
  name: string;
  // Sidebar footer, e.g. status page, support.
  supportLinks?: OperatorLink[];
  // Account menu, e.g. terms, privacy.
  legalLinks?: OperatorLink[];
};

export type DashboardPlugin = {
  name: string;
  // The first plugin's is used.
  operator?: Operator;
  // Shown to owners and admins wherever a team can't do something.
  unavailableLink?: (teamSlug: string) => UnavailableLink;
  // Sections of the team settings page, after the core's.
  teamSettingsSections?: ComponentType<{ team: Team }>[];
  // A sentence added to the warnings about deleting the team, or nothing.
  teamDeletionNotice?: ComponentType<{ team: Team }>;
  // Pages of their own, and items in the account menu (each may render
  // nothing).
  pages?: PluginPage[];
  accountMenuItems?: ComponentType<AccountMenuItemProps>[];
  // For other plugins, keyed by the name of the plugin that reads them. The
  // core never looks inside.
  extensions?: Record<string, unknown>;
};
