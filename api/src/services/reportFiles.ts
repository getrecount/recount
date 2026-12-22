import { eq } from 'drizzle-orm';
import { DeleteObjectsCommand, ListObjectsV2Command } from '@aws-sdk/client-s3';
import { reports } from 'db';

import db from './database';
import logger from './logger';
import { s3 } from './s3';

// Snapshot, PDF, and anything a failed attempt left behind.
export function reportPrefix(projectId: string, reportId?: string): string {
  return reportId
    ? `reports/${projectId}/${reportId}/`
    : `reports/${projectId}/`;
}

// Read before the delete, which cascades the rows away.
export async function portalReportIds(portalId: string): Promise<string[]> {
  const rows = await db
    .select({ id: reports.id })
    .from(reports)
    .where(eq(reports.portal, portalId));
  return rows.map((r) => r.id);
}

// Best effort: dangling files are logged. Returns whether everything went.
export async function deleteReportFiles(prefixes: string[]): Promise<boolean> {
  const bucket = process.env.ASSETS_BUCKET;
  if (!bucket || prefixes.length === 0) {
    return true;
  }
  let ok = true;
  for (const prefix of prefixes) {
    try {
      let token: string | undefined;
      do {
        const page = await s3.send(
          new ListObjectsV2Command({
            Bucket: bucket,
            Prefix: prefix,
            ContinuationToken: token
          })
        );
        const keys = (page.Contents ?? []).flatMap((o) =>
          o.Key ? [o.Key] : []
        );
        if (keys.length > 0) {
          const result = await s3.send(
            new DeleteObjectsCommand({
              Bucket: bucket,
              Delete: { Objects: keys.map((Key) => ({ Key })), Quiet: true }
            })
          );
          for (const error of result.Errors ?? []) {
            ok = false;
            logger.error('Failed to delete report file', {
              key: error.Key,
              code: error.Code,
              s3Message: error.Message
            });
          }
        }
        token = page.IsTruncated ? page.NextContinuationToken : undefined;
      } while (token);
    } catch (err) {
      ok = false;
      logger.error('Failed to delete report files', { prefix, err });
    }
  }
  return ok;
}
