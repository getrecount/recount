import { API_BASE } from '@/api/client';

export const RECOUNT_URL = 'https://recount.refactor.gg';

// Portals live at <team-slug>.<ROOT_DOMAIN>. Must match the API's
// PORTAL_ROOT_DOMAIN; vite.config.ts passes the same value to index.html, and
// refuses to build for production without it. Unset locally, where only
// <team-slug>.localhost works.
const ROOT_DOMAIN: string = import.meta.env.VITE_PORTAL_ROOT_DOMAIN || '';

export const DOCS_URL = `${RECOUNT_URL}/docs`;

// Never treated as a team's portal. index.html keeps a copy for use before JS loads,
// and the API refuses them as team slugs (api/src/utils/slugs.ts).
export const RESERVED_SUBDOMAINS = new Set([
  'app',
  'www',
  'api',
  'cdn',
  'auth',
  'admin',
  'portal',
  'domains',
  'staging',
  'accounts',
  'mail',
  'support',
  'help',
  'blog',
  'docs',
  'status',
  'dashboard'
]);

// <team-slug>.localhost exercises portal routing in local dev.
const PORTAL_HOST_SUFFIXES = ROOT_DOMAIN
  ? [`.${ROOT_DOMAIN}`, '.localhost']
  : ['.localhost'];

function runningOnLocalhost(): boolean {
  const host = window.location.hostname;
  return host === 'localhost' || host.endsWith('.localhost');
}

// On localhost, keeps the current protocol and port.
export function portalUrl(teamSlug: string): string {
  if (runningOnLocalhost()) {
    const { protocol, port } = window.location;
    return `${protocol}//${teamSlug}.localhost${port ? `:${port}` : ''}`;
  }
  return `https://${teamSlug}.${ROOT_DOMAIN}`;
}

// The team whose portal host this page is on, if any.
export function getPortalTeamSlug(): string | undefined {
  if (portalHost) {
    return portalHost.teamSlug;
  }
  const host = window.location.hostname;
  const suffix = PORTAL_HOST_SUFFIXES.find((s) => host.endsWith(s));
  if (!suffix) {
    return undefined;
  }
  const label = host.slice(0, -suffix.length);
  if (!label || label.includes('.') || RESERVED_SUBDOMAINS.has(label)) {
    return undefined;
  }
  return label;
}

// A host a plugin serves a team's portals on, beyond <team>.<root domain>. Only
// the API knows them.
export type PortalHost = { hostname: string; teamSlug: string };

// Resolved via the API at startup (main.tsx), before anything renders.
let portalHost: PortalHost | null = null;

// The app is served nowhere else, so any foreign hostname is a plugin's.
export function onForeignHost(): boolean {
  const host = window.location.hostname;
  const onRootDomain =
    ROOT_DOMAIN !== '' &&
    (host === ROOT_DOMAIN || host.endsWith(`.${ROOT_DOMAIN}`));
  return !(
    onRootDomain ||
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    // IPv4, or bracketed IPv6.
    /^[\d.]+$/.test(host) ||
    host.startsWith('[')
  );
}

// Null also when the host isn't known: the API refuses CORS to it.
export async function lookUpPortalHost(
  hostname: string
): Promise<{ teamSlug: string } | null> {
  const res = await fetch(
    `${API_BASE}/portal-hosts/${encodeURIComponent(hostname)}`
  ).catch(() => null);
  if (!res?.ok) {
    return null;
  }
  const { data } = (await res.json()) as { data: { teamSlug: string } };
  return data;
}

export async function resolvePortalHost(): Promise<PortalHost | null> {
  const hostname = window.location.hostname;
  const team = await lookUpPortalHost(hostname);
  portalHost = team && { hostname, teamSlug: team.teamSlug };
  return portalHost;
}

export function getPortalHost(): PortalHost | null {
  return portalHost;
}

// `portalSlug` is `<portal>` or `<portal>/<project>` (see useRouteSlugs).
export function portalPath(portalSlug: string, path: string): string {
  return `/${portalSlug}${path}`;
}

const CDN_BASE_URL =
  import.meta.env.VITE_CDN_BASE_URL ??
  'http://localhost:9002/recount-dev-assets';

// Mirrors the server's buildLogoUrl (api/src/utils/branding.ts). Branding
// assets are keyed by team slug, not id.
export function portalLogoUrl(teamSlug: string, hash: string): string {
  return `${CDN_BASE_URL}/branding/${teamSlug}/_portals/${hash}.png`;
}

const PORTAL_SIGN_IN_CONTEXT_KEY = 'recount_portal_sign_in_context';

export type PortalSignInContext = { portalSlug: string };

// Redirecting to sign-in loses the route, so GuardedLayout saves the portal
// here for PortalSignInPage to show its branding.
export function savePortalSignInContext(context: PortalSignInContext): void {
  sessionStorage.setItem(PORTAL_SIGN_IN_CONTEXT_KEY, JSON.stringify(context));
}

export function readPortalSignInContext(): PortalSignInContext | null {
  const raw = sessionStorage.getItem(PORTAL_SIGN_IN_CONTEXT_KEY);
  if (!raw) {
    return null;
  }
  try {
    const parsed = JSON.parse(raw);
    if (typeof parsed?.portalSlug === 'string') {
      return parsed as PortalSignInContext;
    }
    return null;
  } catch {
    return null;
  }
}
