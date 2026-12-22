import { apiFetch } from './client';
import type { Team } from '@/types/team';
import type { TeamMember, TeamMemberRole } from '@/types/member';

export async function getTeams(
  token: string,
  signal?: AbortSignal
): Promise<Team[]> {
  const { data } = await apiFetch<{ data: Team[] }>('/teams', token, {
    signal
  });
  return data;
}

export async function createTeam(token: string, name: string): Promise<Team> {
  const { data } = await apiFetch<{ data: Team }>('/teams', token, {
    method: 'POST',
    body: JSON.stringify({ name })
  });
  return data;
}

export async function getTeamMembers(
  token: string,
  teamSlug: string,
  signal?: AbortSignal
): Promise<TeamMember[]> {
  const { data } = await apiFetch<{ data: TeamMember[] }>(
    `/teams/${teamSlug}/members`,
    token,
    { signal }
  );
  return data;
}

export async function updateTeam(
  token: string,
  teamSlug: string,
  name: string
): Promise<Team> {
  const { data } = await apiFetch<{ data: Team }>(`/teams/${teamSlug}`, token, {
    method: 'PATCH',
    body: JSON.stringify({ name })
  });
  return data;
}

export async function deleteTeam(
  token: string,
  teamSlug: string
): Promise<void> {
  await apiFetch(`/teams/${teamSlug}`, token, { method: 'DELETE' });
}

export async function removeTeamMember(
  token: string,
  teamSlug: string,
  userId: string
): Promise<void> {
  await apiFetch(`/teams/${teamSlug}/members/${userId}`, token, {
    method: 'DELETE'
  });
}

export async function revokeTeamInvitation(
  token: string,
  teamSlug: string,
  invitationId: string
): Promise<void> {
  await apiFetch(`/teams/${teamSlug}/invitations/${invitationId}`, token, {
    method: 'DELETE'
  });
}

export async function updateTeamMemberRole(
  token: string,
  teamSlug: string,
  userId: string,
  role: TeamMemberRole
): Promise<void> {
  await apiFetch(`/teams/${teamSlug}/members/${userId}`, token, {
    method: 'PATCH',
    body: JSON.stringify({ role })
  });
}

export async function inviteTeamMember(
  token: string,
  teamSlug: string,
  email: string,
  role: TeamMemberRole
): Promise<void> {
  await apiFetch(`/teams/${teamSlug}/invitations`, token, {
    method: 'POST',
    body: JSON.stringify({ email, role })
  });
}
