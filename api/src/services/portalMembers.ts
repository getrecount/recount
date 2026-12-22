import { and, countDistinct, eq, type InferSelectModel } from 'drizzle-orm';
import { portalMembers, portalProjects, portals, teams } from 'db';

import { portalHostnameForTeam } from '@/plugins';
import {
  buildPortalBrandingResponse,
  type PortalBrandingResponse
} from '@/utils/branding';
import { portalUrl } from '@/utils/portalUrls';
import db from './database';

type PortalMember = InferSelectModel<typeof portalMembers>;

// People, not memberships: someone in two portals counts once.
export async function countPortalMembersForTeam(
  teamId: string,
  q: Pick<typeof db, 'select'> = db
): Promise<number> {
  const [row] = await q
    .select({ total: countDistinct(portalMembers.user) })
    .from(portalMembers)
    .innerJoin(portals, eq(portalMembers.portal, portals.id))
    .where(eq(portals.team, teamId));
  return row?.total ?? 0;
}

export async function getPortalMembers(portalId: string): Promise<
  (PortalMember & {
    userName: string;
    userEmail: string;
  })[]
> {
  const rows = await db.query.portalMembers.findMany({
    where: eq(portalMembers.portal, portalId),
    with: {
      user: { columns: { firstName: true, lastName: true, email: true } }
    },
    orderBy: portalMembers.dateCreated
  });

  return rows.map((r) => ({
    ...r,
    userName: `${r.user.firstName} ${r.user.lastName}`,
    userEmail: r.user.email
  }));
}

export async function getPortalMemberForUser(
  portalId: string,
  userId: string
): Promise<PortalMember | null> {
  const member = await db.query.portalMembers.findFirst({
    where: and(
      eq(portalMembers.portal, portalId),
      eq(portalMembers.user, userId)
    )
  });
  return member ?? null;
}

// `portal` is the portal_projects link, which rollups, reports and saved views
// are keyed by.
export type PortalProjectMember = {
  id: string;
  portal: string;
  project: string;
  metadataFilter: Record<string, unknown> | null;
  sharedWorkflows: string[];
};

// The restrictions every portal-member read of the project applies.
export function portalUserOfLink(
  link: Pick<
    InferSelectModel<typeof portalProjects>,
    'id' | 'metadataFilter' | 'sharedWorkflows'
  >
): {
  metadataFilter: Record<string, unknown> | null;
  sharedWorkflows: string[];
  portal: string;
} {
  return {
    metadataFilter: (link.metadataFilter ?? null) as Record<
      string,
      unknown
    > | null,
    sharedWorkflows: link.sharedWorkflows,
    portal: link.id
  };
}

export function toPortalProjectMember(
  member: { id: string },
  link: InferSelectModel<typeof portalProjects>
): PortalProjectMember {
  return {
    ...portalUserOfLink(link),
    id: member.id,
    project: link.project
  };
}

export async function getPortalMembershipsForUser(userId: string): Promise<
  {
    id: string;
    portalId: string;
    portalName: string;
    portalSlug: string;
    teamName: string;
    teamSlug: string;
    portalUrl: string;
    branding: PortalBrandingResponse;
  }[]
> {
  const rows = await db
    .select({
      id: portalMembers.id,
      portalId: portals.id,
      teamName: teams.name,
      teamSlug: teams.slug,
      portalName: portals.name,
      portalSlug: portals.slug,
      portalDescription: portals.description,
      portalBranding: portals.branding
    })
    .from(portalMembers)
    .innerJoin(portals, eq(portalMembers.portal, portals.id))
    .innerJoin(teams, eq(portals.team, teams.id))
    .where(eq(portalMembers.user, userId))
    .orderBy(teams.name, portals.name);

  const teamSlugs = [...new Set(rows.map((r) => r.teamSlug))];
  const hostnames = new Map(
    await Promise.all(
      teamSlugs.map(
        async (slug) => [slug, await portalHostnameForTeam(slug)] as const
      )
    )
  );

  return rows.map((r) => ({
    id: r.id,
    portalId: r.portalId,
    portalName: r.portalName,
    portalSlug: r.portalSlug,
    teamName: r.teamName,
    teamSlug: r.teamSlug,
    portalUrl: portalUrl(r.teamSlug, r.portalSlug, hostnames.get(r.teamSlug)),
    branding: buildPortalBrandingResponse(
      {
        name: r.portalName,
        description: r.portalDescription,
        branding: r.portalBranding
      },
      r.teamSlug
    )
  }));
}

export async function deletePortalMember(
  memberId: string,
  portalId: string
): Promise<void> {
  await db
    .delete(portalMembers)
    .where(
      and(eq(portalMembers.id, memberId), eq(portalMembers.portal, portalId))
    );
}
