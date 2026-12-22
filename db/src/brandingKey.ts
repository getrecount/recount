// Shared by the API (writes) and report generator (reads). The `branding/`
// prefix is all that's publicly readable. `_portals` can't be
// a slug, so it never collides with a project folder.
export function brandingKey(teamSlug: string, hash: string): string {
  return `branding/${teamSlug}/_portals/${hash}.png`;
}
