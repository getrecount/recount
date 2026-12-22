import { and, eq, gt, isNotNull, sql } from 'drizzle-orm';
import { traces, sandboxTraces, portalTraceCondition } from 'db';

import _db from './database';

export interface PortalUserMetadataRestriction {
  metadataFilter: Record<string, unknown> | null;
  sharedWorkflows?: string[];
}

type DbInstance = typeof _db;

export function createTraceFilterKeysFunctions(dbInstance: DbInstance) {
  async function getTraceFilterKeys(
    projectId: string,
    sandbox: boolean = false,
    portalUser?: PortalUserMetadataRestriction
  ): Promise<string[]> {
    if (sandbox) {
      const rows = await dbInstance
        .selectDistinct({
          key: sql<string>`jsonb_object_keys(${sandboxTraces.metadata})`
        })
        .from(sandboxTraces)
        .where(
          and(
            eq(sandboxTraces.project, projectId),
            isNotNull(sandboxTraces.metadata),
            gt(sandboxTraces.dateExpires, sql`now()`)
          )
        )
        .orderBy(sql`jsonb_object_keys(${sandboxTraces.metadata})`);

      return rows.map((r) => r.key);
    }

    const rows = await dbInstance
      .selectDistinct({
        key: sql<string>`jsonb_object_keys(${traces.metadata})`
      })
      .from(traces)
      .where(
        and(
          eq(traces.project, projectId),
          isNotNull(traces.metadata),
          gt(traces.dateExpires, sql`now()`),
          portalTraceCondition(portalUser)
        )
      )
      .orderBy(sql`jsonb_object_keys(${traces.metadata})`);

    return rows.map((r) => r.key);
  }

  async function getTraceEnvironments(
    projectId: string,
    sandbox: boolean = false,
    portalUser?: PortalUserMetadataRestriction
  ): Promise<string[]> {
    if (sandbox) {
      const rows = await dbInstance
        .selectDistinct({ env: sandboxTraces.environment })
        .from(sandboxTraces)
        .where(
          and(
            eq(sandboxTraces.project, projectId),
            gt(sandboxTraces.dateExpires, sql`now()`),
            isNotNull(sandboxTraces.environment)
          )
        )
        .orderBy(sandboxTraces.environment);

      return rows.map((r) => r.env!);
    }

    const rows = await dbInstance
      .selectDistinct({ env: traces.environment })
      .from(traces)
      .where(
        and(
          eq(traces.project, projectId),
          gt(traces.dateExpires, sql`now()`),
          isNotNull(traces.environment),
          portalTraceCondition(portalUser)
        )
      )
      .orderBy(traces.environment);

    return rows.map((r) => r.env!);
  }

  return { getTraceFilterKeys, getTraceEnvironments };
}

export const { getTraceFilterKeys, getTraceEnvironments } =
  createTraceFilterKeysFunctions(_db);
