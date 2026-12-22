const APP_URL = process.env.DASHBOARD_URL ?? 'http://localhost:5173';
// Portals are served under <team-slug>.<this>. Required in production
// (requiredSettings.ts); unset locally, where only <team-slug>.localhost works.
export const PORTAL_ROOT_DOMAIN: string | undefined =
  process.env.PORTAL_ROOT_DOMAIN || undefined;

// <team-slug>.localhost on the dashboard's port in local development.
export function teamPortalOrigin(teamSlug: string): string {
  const app = new URL(APP_URL);
  if (app.hostname === 'localhost') {
    return `${app.protocol}//${teamSlug}.localhost${app.port ? `:${app.port}` : ''}`;
  }
  if (!PORTAL_ROOT_DOMAIN) {
    throw new Error('PORTAL_ROOT_DOMAIN is not set');
  }
  return `https://${teamSlug}.${PORTAL_ROOT_DOMAIN}`;
}

// The plugin-given hostname if any (portalHostnameForTeam), else the team's
// portal domain. No trailing slash.
export function portalUrl(
  teamSlug: string,
  portalSlug: string,
  hostname?: string | null
): string {
  const origin = hostname ? `https://${hostname}` : teamPortalOrigin(teamSlug);
  return `${origin}/${portalSlug}`;
}

// On the portal's own host, since sessions don't carry across domains.
export function portalInviteUrl(portalUrl: string, token: string): string {
  return `${portalUrl}/-/invite/${encodeURIComponent(token)}`;
}
