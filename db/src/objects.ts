// Deleting S3 objects, shared by the archive and report purges.

import { DeleteObjectsCommand, type S3Client } from '@aws-sdk/client-s3';

// A thousand per request (S3's limit). Keys S3 couldn't delete are logged and
// returned for the caller to retry.
export async function deleteObjects(
  s3: Pick<S3Client, 'send'>,
  bucket: string,
  keys: string[]
): Promise<Set<string>> {
  const failed = new Set<string>();
  for (let i = 0; i < keys.length; i += 1000) {
    const result = await s3.send(
      new DeleteObjectsCommand({
        Bucket: bucket,
        Delete: {
          Objects: keys.slice(i, i + 1000).map((Key) => ({ Key })),
          Quiet: true
        }
      })
    );
    for (const error of result.Errors ?? []) {
      console.error(
        `Couldn't delete ${error.Key}: ${error.Code} ${error.Message}`
      );
      if (error.Key) {
        failed.add(error.Key);
      }
    }
  }
  return failed;
}
