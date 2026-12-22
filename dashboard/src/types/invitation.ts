import type { TeamMemberRole } from './member';

export type PendingInvitation = {
  id: string;
  email: string;
  role: TeamMemberRole;
  token: string;
  dateCreated: string;
  dateExpires: string;
  team: { id: string; name: string; slug: string };
};
