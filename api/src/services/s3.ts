import { createHash } from 'crypto';
import { PutObjectCommand } from '@aws-sdk/client-s3';
import { eq } from 'drizzle-orm';
import { brandingKey, pendingDeletions } from 'db';
import { createS3Client } from 'platform/s3';

import db from './database';

const bucket = process.env.ASSETS_BUCKET;
const cdnBaseUrl = process.env.CDN_BASE_URL;

export const s3 = createS3Client();

// For signing browser download links only (see S3ClientOptions.forPresigning).
export const presigningS3 = createS3Client({ forPresigning: true });

export async function uploadBrandingAsset({
  teamSlug,
  buffer,
  contentType
}: {
  teamSlug: string;
  buffer: Buffer;
  contentType: string;
}): Promise<{ hash: string; url: string }> {
  if (!bucket || !cdnBaseUrl) {
    throw new Error('ASSETS_BUCKET / CDN_BASE_URL not set');
  }

  const hash = createHash('sha256').update(buffer).digest('hex');
  const key = brandingKey(teamSlug, hash);

  // The same logo may have been deleted recently, so stop the purge job from
  // deleting this one. In a transaction so that stands if the upload fails.
  await db.transaction(async (tx) => {
    await tx.delete(pendingDeletions).where(eq(pendingDeletions.path, key));
    await s3.send(
      new PutObjectCommand({
        Bucket: bucket,
        Key: key,
        Body: buffer,
        ContentType: contentType,
        CacheControl: 'public, max-age=31536000, immutable'
      })
    );
  });

  // Only `hash` is persisted; the URL is for the upload UI to render immediately.
  return { hash, url: `${cdnBaseUrl}/${key}` };
}
