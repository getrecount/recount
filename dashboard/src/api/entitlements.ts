import { apiFetch, teamApiPath } from './client';
import type { Retention } from '@/types/report';

// All on unless a plugin says otherwise.
export type TeamFeatures = {
  portals: boolean;
  reports: boolean;
  reportScheduling: boolean;
  mcp: boolean;
  auditRecords: boolean;
};

// Limits are null when unlimited.
export type Entitlements = {
  features: TeamFeatures;
  monthlySpanQuota: number | null;
  maxRetentionDays: number | null;
  maxProjects: number | null;
  maxMembers: number | null;
  maxPortals: number | null;
  // How long reports may be kept, shortest first.
  reportRetention: Retention[];
  usage: {
    periodStart: string;
    periodEnd: string;
    spansIngested: number;
    projects: number;
    // Includes pending invitations.
    members: number;
    portals: number;
  };
};

export async function getEntitlements(
  token: string,
  teamSlug: string,
  signal?: AbortSignal
): Promise<Entitlements> {
  const { data } = await apiFetch<{ data: Entitlements }>(
    `${teamApiPath(teamSlug)}/entitlements`,
    token,
    { signal }
  );
  return data;
}
