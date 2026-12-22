import 'express';
import type { InferSelectModel } from 'drizzle-orm';

import type { Entitlements, users, teams, projects, portals } from 'db';
import type { PortalProjectMember } from '@/services/portalMembers';
import type { PortalProject } from '@/services/portals';

type TeamRole = 'owner' | 'admin' | 'developer' | 'member';

declare global {
  namespace Express {
    interface Request {
      recountUser?: InferSelectModel<typeof users>;
      recountTeam?: InferSelectModel<typeof teams>;
      recountTeamRole?: TeamRole;
      recountProject?: InferSelectModel<typeof projects>;
      recountSandbox?: boolean;
      // On /ingest.
      recountEntitlements?: Entitlements;
      // On /ingest: raw body size in bytes.
      recountBodyBytes?: number;
      recountProjectMember?: PortalProjectMember;
      // Sees what members do, but can't act as one.
      recountPortalPreview?: boolean;
      recountPortal?: InferSelectModel<typeof portals>;
      recountPortalProjects?: PortalProject[];
      // On the Portal API, in place of a signed-in user.
      recountPortalApiKey?: { id: string; name: string };
      recountPortalProjectRows?: Map<string, InferSelectModel<typeof projects>>;
    }
  }
}
