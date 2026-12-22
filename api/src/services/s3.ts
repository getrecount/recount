import { createHash } from 'crypto';
import { PutObjectCommand, DeleteObjectCommand } from '@aws-sdk/client-s3';
import { brandingKey } from 'db';
import { createS3Client } from 'platform/s3';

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

  await s3.send(
    new PutObjectCommand({
      Bucket: bucket,
      Key: key,
      Body: buffer,
      ContentType: contentType,
      CacheControl: 'public, max-age=31536000, immutable'
    })
  );

  // Only `hash` is persisted; the URL is for the upload UI to render immediately.
  return { hash, url: `${cdnBaseUrl}/${key}` };
}

export async function deleteBrandingAsset({
  teamSlug,
  hash
}: {
  teamSlug: string;
  hash: string;
}): Promise<void> {
  if (!bucket) {
    throw new Error('ASSETS_BUCKET not set');
  }

  const key = brandingKey(teamSlug, hash);
  await s3.send(new DeleteObjectCommand({ Bucket: bucket, Key: key }));
}
