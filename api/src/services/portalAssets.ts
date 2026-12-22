import { brandingKey, portals, type Db } from 'db';
import { eq } from 'drizzle-orm';

import type { PortalBrandingShape } from '@/utils/branding';

export function brandingLogoHashes(branding: unknown): string[] {
  const logo = ((branding ?? {}) as PortalBrandingShape).logo;
  return logo ? [logo] : [];
}

// The storage keys of every logo the team's portals use.
export async function teamLogoKeys(
  tx: Db,
  team: { id: string; slug: string }
): Promise<string[]> {
  const rows = await tx
    .select({ branding: portals.branding })
    .from(portals)
    .where(eq(portals.team, team.id));
  const hashes = new Set(rows.flatMap((p) => brandingLogoHashes(p.branding)));
  return [...hashes].map((hash) => brandingKey(team.slug, hash));
}
