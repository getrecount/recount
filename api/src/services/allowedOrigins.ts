import { teamForPortalHostname } from '@/plugins';
import { PORTAL_ROOT_DOMAIN } from '@/utils/portalUrls';

const escapeRegExp = (text: string) =>
  text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function dashboardOrigin(): string | null {
  try {
    return process.env.DASHBOARD_URL
      ? new URL(process.env.DASHBOARD_URL).origin
      : null;
  } catch {
    return null;
  }
}

// The app and every <team>.<root domain> portal subdomain.
const ALLOWED_ORIGINS = PORTAL_ROOT_DOMAIN
  ? [new RegExp(`^https://[a-z0-9-]+\\.${escapeRegExp(PORTAL_ROOT_DOMAIN)}$`)]
  : [];
const DASHBOARD_ORIGIN = dashboardOrigin();

const LOCAL_ORIGINS = [
  /^https?:\/\/localhost(:\d+)?$/,
  // <team>.localhost, for testing portal routing locally.
  /^https?:\/\/[a-z0-9-]+\.localhost(:\d+)?$/
];

// Recount's own hosts, those a plugin serves portals on, and localhost outside
// production. Used for CORS and for which pages may make changes (session.ts).
export async function isAllowedOrigin(origin: string): Promise<boolean> {
  if (
    origin === DASHBOARD_ORIGIN ||
    ALLOWED_ORIGINS.some((pattern) => pattern.test(origin))
  ) {
    return true;
  }
  if (
    process.env.NODE_ENV !== 'production' &&
    LOCAL_ORIGINS.some((pattern) => pattern.test(origin))
  ) {
    return true;
  }
  let url: URL;
  try {
    url = new URL(origin);
  } catch {
    return false;
  }
  return (
    url.protocol === 'https:' &&
    !url.port &&
    (await teamForPortalHostname(url.hostname)) !== null
  );
}
