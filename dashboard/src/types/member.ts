export type TeamMemberRole = 'owner' | 'admin' | 'developer' | 'member';

export type TeamMember = {
  id: string;
  firstName: string | null;
  lastName: string | null;
  email: string;
  role: TeamMemberRole;
  dateCreated: string;
  dateExpires?: string;
  status: 'active' | 'pending';
};
