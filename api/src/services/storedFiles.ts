import { deletePath } from 'db';

import logger from './logger';
import { s3 } from './s3';

// How long a request spends deleting files before leaving them to the purge job.
const BUDGET_MS = 10_000;

// Deletes files now rather than at the next purge. Best effort: the paths must
// already be queued (queueFileDeletions), so the purge job deletes any left.
export async function deleteFiles(paths: string[]): Promise<void> {
  const bucket = process.env.ASSETS_BUCKET;
  if (!bucket) {
    return;
  }
  const until = new Date(Date.now() + BUDGET_MS);
  for (const path of paths) {
    try {
      if (!(await deletePath(s3, bucket, path, until))) {
        logger.warn('Left stored files for the purge job', { path });
        return;
      }
    } catch (err) {
      logger.error('Failed to delete stored files; the purge job will retry', {
        path,
        err
      });
    }
  }
}
