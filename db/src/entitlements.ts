import { eq, sql, type SQL } from 'drizzle-orm';
import type { AnyPgColumn } from 'drizzle-orm/pg-core';

import type { Db } from './index';
import { teamEntitlements, type reportRetention } from './schema';

export type ReportRetention = (typeof reportRetention.enumValues)[number];

// Shortest first.
export const REPORT_RETENTIONS: readonly ReportRetention[] = [
  '90d',
  '6m',
  '1y',
  '2y',
  '3y',
  '7y',
  'forever'
];

export type Features = {
  portals: boolean;
  mcp: boolean;
  // Without it, existing reports are kept but unreadable; only the public
  // verify page still answers for them.
  reports: boolean;
  // Without it, schedules pause but keep their settings.
  reportScheduling: boolean;
  // Record sets, the Records area, exports and the trace archive. Without it
  // extraction and archiving stop; what's kept stays until its retention.
  auditRecords: boolean;
};

export type Feature = keyof Features;

// Null is unlimited.
export type Entitlements = {
  features: Features;
  monthlySpanQuota: number | null;
  maxIngestBytes: number | null;
  maxRetentionDays: number | null;
  maxProjects: number | null;
  maxMembers: number | null;
  maxPortals: number | null;
  // Shortest first; null is every period.
  reportRetention: ReportRetention[] | null;
  // Null counts calendar months.
  usagePeriod: { start: Date; end: Date } | null;
  // Set when ingest is blocked, as the reason given.
  ingestBlockedReason: string | null;
};

// A team with no row: everything, without limits.
export const UNLIMITED_ENTITLEMENTS: Entitlements = {
  features: {
    portals: true,
    mcp: true,
    reports: true,
    reportScheduling: true,
    auditRecords: true
  },
  monthlySpanQuota: null,
  maxIngestBytes: null,
  maxRetentionDays: null,
  maxProjects: null,
  maxMembers: null,
  maxPortals: null,
  reportRetention: null,
  usagePeriod: null,
  ingestBlockedReason: null
};

type Row = typeof teamEntitlements.$inferSelect;

function entitlementsFromRow(row: Row | null | undefined): Entitlements {
  if (!row) {
    // A copy, so a caller mutating it can't change it for every team without a
    // row.
    return {
      ...UNLIMITED_ENTITLEMENTS,
      features: { ...UNLIMITED_ENTITLEMENTS.features }
    };
  }
  return {
    features: {
      portals: row.portals,
      mcp: row.mcp,
      reports: row.reports,
      reportScheduling: row.reportScheduling,
      auditRecords: row.auditRecords
    },
    monthlySpanQuota: row.monthlySpanQuota,
    maxIngestBytes: row.maxIngestBytes,
    maxRetentionDays: row.maxRetentionDays,
    maxProjects: row.maxProjects,
    maxMembers: row.maxMembers,
    maxPortals: row.maxPortals,
    reportRetention: row.reportRetention
      ? REPORT_RETENTIONS.filter((r) => row.reportRetention!.includes(r))
      : null,
    usagePeriod:
      row.usagePeriodStart && row.usagePeriodEnd
        ? { start: row.usagePeriodStart, end: row.usagePeriodEnd }
        : null,
    ingestBlockedReason: row.ingestBlockedReason
  };
}

export async function getTeamEntitlements(
  db: Pick<Db, 'select'>,
  teamId: string
): Promise<Entitlements> {
  const [row] = await db
    .select()
    .from(teamEntitlements)
    .where(eq(teamEntitlements.team, teamId))
    .limit(1);
  return entitlementsFromRow(row);
}

// Writes the whole set: whatever decides entitlements owns all of them.
export async function setTeamEntitlements(
  db: Db,
  teamId: string,
  e: Entitlements
): Promise<void> {
  const values = {
    ...e.features,
    monthlySpanQuota: e.monthlySpanQuota,
    maxIngestBytes: e.maxIngestBytes,
    maxRetentionDays: e.maxRetentionDays,
    maxProjects: e.maxProjects,
    maxMembers: e.maxMembers,
    maxPortals: e.maxPortals,
    reportRetention: e.reportRetention,
    usagePeriodStart: e.usagePeriod?.start ?? null,
    usagePeriodEnd: e.usagePeriod?.end ?? null,
    ingestBlockedReason: e.ingestBlockedReason,
    dateUpdated: new Date()
  };
  await db
    .insert(teamEntitlements)
    .values({ team: teamId, ...values })
    .onConflictDoUpdate({ target: teamEntitlements.team, set: values });
}

const FEATURE_COLUMNS: Record<Feature, AnyPgColumn> = {
  portals: teamEntitlements.portals,
  mcp: teamEntitlements.mcp,
  reports: teamEntitlements.reports,
  reportScheduling: teamEntitlements.reportScheduling,
  auditRecords: teamEntitlements.auditRecords
};

// A team without a row has every feature.
export function teamHasFeature(team: SQL | AnyPgColumn, feature: Feature): SQL {
  return sql`coalesce((
    SELECT ${FEATURE_COLUMNS[feature]} FROM ${teamEntitlements}
    WHERE ${teamEntitlements.team} = ${team}
  ), true)`;
}

export function allowedReportRetention(e: Entitlements): ReportRetention[] {
  return e.reportRetention ?? [...REPORT_RETENTIONS];
}

// The template's retention, capped at the longest allowed (entitlements may
// have shrunk since).
export function reportRetentionFor(
  e: Entitlements,
  retention: ReportRetention
): ReportRetention {
  const allowed = allowedReportRetention(e);
  if (allowed.length === 0 || allowed.includes(retention)) {
    return retention;
  }
  return allowed[allowed.length - 1];
}
