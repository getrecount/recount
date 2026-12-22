import { eq } from 'drizzle-orm';
import { portals } from 'db';

// Apart from portals.ts because teams.ts needs this too, and importing it from
// there would create a cycle.
import db from './database';
import logger from './logger';
import { deleteBrandingAsset } from './s3';
import type { PortalBrandingShape } from '@/utils/branding';

type PortalAssets = {
  brandingHashes: string[];
};

export function brandingLogoHashes(branding: unknown): string[] {
  const logo = ((branding ?? {}) as PortalBrandingShape).logo;
  return logo ? [logo] : [];
}

// For whole-team deletes, so no refcount is needed: nothing survives to
// reference anything. Call before deleting the team row, since portals cascade
// away with it.
export async function collectPortalAssetsForTeam(
  teamId: string
): Promise<PortalAssets> {
  const portalRows = await db
    .select({ branding: portals.branding })
    .from(portals)
    .where(eq(portals.team, teamId));

  const brandingHashes = [
    ...new Set(portalRows.flatMap((p) => brandingLogoHashes(p.branding)))
  ];

  return { brandingHashes };
}

// Best effort: a dangling S3 object is logged, not worth failing the request over.
export async function deletePortalAssets(
  { brandingHashes }: PortalAssets,
  teamSlug: string
): Promise<void> {
  await Promise.all(
    brandingHashes.map((hash) =>
      deleteBrandingAsset({ teamSlug, hash }).catch((err) => {
        logger.error('Failed to delete branding asset', { hash, err });
      })
    )
  );
}
