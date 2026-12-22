import { apiFetch, API_BASE } from './client';
import type {
  ProjectMember,
  ProjectInvitation,
  ProjectMembership,
  PortalBrandingFields
} from '@/types/projectMember';

const portalBase = (teamSlug: string, portalId: string) =>
  `/teams/${teamSlug}/portals/${portalId}`;

export async function getPortalMembers(
  token: string,
  teamSlug: string,
  portalId: string,
  signal?: AbortSignal
): Promise<ProjectMember[]> {
  const { data } = await apiFetch<{ data: ProjectMember[] }>(
    `${portalBase(teamSlug, portalId)}/members`,
    token,
    { signal }
  );
  return data;
}

export async function removePortalMember(
  token: string,
  teamSlug: string,
  portalId: string,
  memberId: string
): Promise<void> {
  await apiFetch(
    `${portalBase(teamSlug, portalId)}/members/${memberId}`,
    token,
    {
      method: 'DELETE'
    }
  );
}

export async function getPortalInvitations(
  token: string,
  teamSlug: string,
  portalId: string,
  signal?: AbortSignal
): Promise<ProjectInvitation[]> {
  const { data } = await apiFetch<{ data: ProjectInvitation[] }>(
    `${portalBase(teamSlug, portalId)}/invitations`,
    token,
    { signal }
  );
  return data;
}

export async function invitePortalMember(
  token: string,
  teamSlug: string,
  portalId: string,
  params: { email: string }
): Promise<ProjectInvitation> {
  const { data } = await apiFetch<{ data: ProjectInvitation }>(
    `${portalBase(teamSlug, portalId)}/invitations`,
    token,
    { method: 'POST', body: JSON.stringify(params) }
  );
  return data;
}

export async function revokePortalInvitation(
  token: string,
  teamSlug: string,
  portalId: string,
  invitationId: string
): Promise<void> {
  await apiFetch(
    `${portalBase(teamSlug, portalId)}/invitations/${invitationId}`,
    token,
    { method: 'DELETE' }
  );
}

export async function getProjectInvitationByToken(
  inviteToken: string
): Promise<{
  id: string;
  email: string;
  token: string;
  dateExpires: string;
  teamSlug: string;
  inviterName: string;
  portalName: string;
  portalSlug: string;
  portalDescription: string | null;
  portalBranding: PortalBrandingFields | null;
  // On the host the portal is served from.
  inviteUrl: string;
} | null> {
  const res = await fetch(
    `${API_BASE}/project-invitations/token/${inviteToken}`
  );
  if (!res.ok) {
    return null;
  }
  const { data } = await res.json();
  return data;
}

export async function acceptProjectInvitation(
  token: string,
  inviteToken: string
): Promise<{
  teamSlug: string;
  portalSlug: string;
  // On the host the portal is served from.
  portalUrl: string;
}> {
  const { data } = await apiFetch<{
    data: {
      teamSlug: string;
      portalSlug: string;
      portalUrl: string;
    };
  }>(`/project-invitations/token/${inviteToken}/accept`, token, {
    method: 'POST'
  });
  return data;
}

export async function declineProjectInvitation(
  token: string,
  inviteToken: string
): Promise<void> {
  await apiFetch(`/project-invitations/token/${inviteToken}/decline`, token, {
    method: 'POST'
  });
}

export async function getMyProjectMemberships(
  token: string,
  signal?: AbortSignal
): Promise<ProjectMembership[]> {
  const { data } = await apiFetch<{ data: ProjectMembership[] }>(
    '/users/project-memberships',
    token,
    { signal }
  );
  return data;
}
