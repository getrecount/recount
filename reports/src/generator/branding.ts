import { GetObjectCommand, type S3Client } from '@aws-sdk/client-s3';

import { brandingKey } from 'db';

// Not imported: reports/ doesn't depend on the api package.
type PortalBranding = { logo?: string | null; accent?: string | null };

// Read from the bucket, not the CDN, and embedded as a data: URL: the worker
// may have no internet access.
export async function resolveBranding(
  s3: S3Client,
  bucket: string,
  teamSlug: string,
  branding: unknown
): Promise<{ logo: string | null; accent: string | null }> {
  const shape = (branding ?? {}) as PortalBranding;
  const hash = shape.logo ?? null;
  const accent = shape.accent ?? null;
  if (!hash) {
    return { logo: null, accent };
  }

  try {
    const response = await s3.send(
      new GetObjectCommand({
        Bucket: bucket,
        Key: brandingKey(teamSlug, hash)
      })
    );
    const bytes = await response.Body!.transformToByteArray();
    const contentType = response.ContentType ?? 'image/png';
    return {
      logo: `data:${contentType};base64,${Buffer.from(bytes).toString('base64')}`,
      accent
    };
  } catch (err) {
    // The logo is cosmetic: a missing one shouldn't fail the report.
    console.error(`Failed to resolve logo for ${teamSlug}: ${err}`);
    return { logo: null, accent };
  }
}
