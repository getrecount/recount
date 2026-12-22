import { UNLIMITED_ENTITLEMENTS, type Entitlements, type Features } from 'db';

// Sample entitlement levels for tests: 'none' has no features and tight
// limits, 'most' has most features, 'all' has everything.
const NONE: Features = {
  portals: false,
  mcp: false,
  reports: false,
  reportScheduling: false,
  auditRecords: false
};

const LEVELS: Record<string, Omit<Entitlements, 'usagePeriod'>> = {
  none: {
    features: NONE,
    monthlySpanQuota: 50_000,
    maxIngestBytes: 256 * 1024,
    maxRetentionDays: 7,
    maxProjects: 2,
    maxMembers: 2,
    maxPortals: 0,
    reportRetention: [],
    ingestBlockedReason: null
  },
  most: {
    features: {
      ...UNLIMITED_ENTITLEMENTS.features,
      auditRecords: false
    },
    monthlySpanQuota: 2_000_000,
    maxIngestBytes: 256 * 1024,
    maxRetentionDays: 90,
    maxProjects: null,
    maxMembers: null,
    maxPortals: 1,
    reportRetention: ['90d', '6m', '1y', '2y'],
    ingestBlockedReason: null
  },
  all: {
    features: { ...UNLIMITED_ENTITLEMENTS.features },
    monthlySpanQuota: null,
    maxIngestBytes: 512 * 1024,
    maxRetentionDays: 365,
    maxProjects: null,
    maxMembers: null,
    maxPortals: null,
    reportRetention: ['90d', '6m', '1y', '2y', '3y', '7y', 'forever'],
    ingestBlockedReason: null
  }
};

// An unknown level is 'none'.
export function entitlementsFor(
  level: string,
  periodStart = new Date('2026-01-01T00:00:00Z'),
  periodEnd = new Date('2026-02-01T00:00:00Z')
): Entitlements {
  const e = LEVELS[level] ?? LEVELS.none;
  return {
    ...e,
    features: { ...e.features },
    reportRetention: e.reportRetention && [...e.reportRetention],
    usagePeriod: { start: periodStart, end: periodEnd }
  };
}
