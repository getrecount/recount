// Team slugs double as DNS labels, so they must be valid subdomains.
export function toSlug(name: string): string {
  return name
    .toLowerCase()
    .trim()
    .replace(/\s+/g, '-')
    .replace(/[^a-z0-9-]/g, '')
    .replace(/^-+|-+$/g, '');
}

// Hosts Recount uses, or that could pass for its own, under the portal domain.
// The dashboard keeps its own copy (RESERVED_SUBDOMAINS in src/config.ts).
const RESERVED_TEAM_SLUGS = new Set([
  'app',
  'api',
  'cdn',
  'domains',
  'staging',
  'www',
  'auth',
  'admin',
  'portal',
  'dashboard',
  'accounts',
  'mail',
  'support',
  'help',
  'blog',
  'docs',
  'status'
]);

// More for this deployment, such as its other hosts or its owner's name.
function extraReservedSlugs(): Set<string> {
  return new Set(
    (process.env.RESERVED_TEAM_SLUGS ?? '')
      .split(',')
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean)
  );
}

export function isReservedTeamSlug(slug: string): boolean {
  return RESERVED_TEAM_SLUGS.has(slug) || extraReservedSlugs().has(slug);
}

// No path words need reserving: non-slug pages sit behind '-', which no slug
// can be.
