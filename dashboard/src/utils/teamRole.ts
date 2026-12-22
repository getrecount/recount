import type { TeamMember, TeamMemberRole } from '@/types/member';

// Matches any of the user's addresses; the invited one needn't be primary.
export function roleForEmails(
  members: Pick<TeamMember, 'email' | 'role'>[],
  emails: string[]
): TeamMemberRole | null {
  const mine = new Set(emails.map((e) => e.toLowerCase()));
  return members.find((m) => mine.has(m.email.toLowerCase()))?.role ?? null;
}
