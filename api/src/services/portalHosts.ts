import { and, eq, gt, sql } from 'drizzle-orm';
import {
  portalInvitations,
  portalMembers,
  portals,
  teamMembers,
  teams,
  users
} from 'db';

import { teamForPortalHostname } from '@/plugins';
import { PORTAL_ROOT_DOMAIN } from '@/utils/portalUrls';
import { isReservedTeamSlug } from '@/utils/slugs';
import db from './database';

export type PortalTeam = { id: string; name: string; owner: string };

const PORTAL_ROOTS = PORTAL_ROOT_DOMAIN
  ? [PORTAL_ROOT_DOMAIN, 'localhost']
  : ['localhost'];

// The team's portal subdomain (<team>.localhost in development), or a host a
// plugin serves it on.
async function teamSlugForOrigin(origin: string): Promise<string | null> {
  let hostname: string;
  try {
    hostname = new URL(origin).hostname.toLowerCase();
  } catch {
    return null;
  }
  for (const root of PORTAL_ROOTS) {
    if (hostname === root) {
      return null;
    }
    if (hostname.endsWith(`.${root}`)) {
      const label = hostname.slice(0, -root.length - 1);
      return label.includes('.') || isReservedTeamSlug(label) ? null : label;
    }
  }
  return (await teamForPortalHostname(hostname))?.teamSlug ?? null;
}

// `onPortalHost` without a team is an unclaimed portal address.
export async function portalTeamForOrigin(
  origin: string | undefined
): Promise<{ onPortalHost: boolean; team: PortalTeam | null }> {
  const slug = origin ? await teamSlugForOrigin(origin) : null;
  if (!slug) {
    return { onPortalHost: false, team: null };
  }
  const [team] = await db
    .select({ id: teams.id, name: teams.name, owner: teams.owner })
    .from(teams)
    .where(eq(teams.slug, slug))
    .limit(1);
  return { onPortalHost: true, team: team ?? null };
}

// Members, invitees, and team members (who can preview). Portals don't allow
// sign-up. `email` is already lowercased.
export async function canSignInToPortals(
  team: PortalTeam,
  email: string,
  now: Date = new Date()
): Promise<boolean> {
  const theirs = sql`lower(${users.email}) = ${email}`;

  // All four run regardless, so timing doesn't reveal whether the address has access.
  const found = await Promise.all([
    db
      .select({ id: users.id })
      .from(users)
      .where(and(eq(users.id, team.owner), theirs))
      .limit(1),
    db
      .select({ id: teamMembers.id })
      .from(teamMembers)
      .innerJoin(users, eq(users.id, teamMembers.user))
      .where(and(eq(teamMembers.team, team.id), theirs))
      .limit(1),
    db
      .select({ id: portalMembers.id })
      .from(portalMembers)
      .innerJoin(portals, eq(portals.id, portalMembers.portal))
      .innerJoin(users, eq(users.id, portalMembers.user))
      .where(and(eq(portals.team, team.id), theirs))
      .limit(1),
    db
      .select({ id: portalInvitations.id })
      .from(portalInvitations)
      .innerJoin(portals, eq(portals.id, portalInvitations.portal))
      .where(
        and(
          eq(portals.team, team.id),
          sql`lower(${portalInvitations.email}) = ${email}`,
          gt(portalInvitations.dateExpires, now)
        )
      )
      .limit(1)
  ]);
  return found.some((rows) => rows.length > 0);
}

// For the sign-in email.
export async function portalName(
  team: PortalTeam,
  portalSlug: string | undefined
): Promise<string | null> {
  if (!portalSlug) {
    return null;
  }
  const [portal] = await db
    .select({ name: portals.name })
    .from(portals)
    .where(and(eq(portals.team, team.id), eq(portals.slug, portalSlug)))
    .limit(1);
  return portal?.name ?? null;
}
