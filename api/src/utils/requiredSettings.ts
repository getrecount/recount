// Settings with no default in production, so a deployment never sends mail or
// links under someone else's domain. Locally each has one (see .env.example).
const REQUIRED_IN_PRODUCTION = ['PORTAL_ROOT_DOMAIN', 'MAIL_FROM_ADDRESS'];

export function missingSettings(
  env: NodeJS.ProcessEnv = process.env
): string[] {
  if (env.NODE_ENV !== 'production') {
    return [];
  }
  return REQUIRED_IN_PRODUCTION.filter((name) => !env[name]);
}
