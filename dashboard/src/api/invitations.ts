import { apiFetch, API_BASE } from './client';
import type { PendingInvitation } from '@/types/invitation';

export async function getMyInvitations(
  token: string,
  signal?: AbortSignal
): Promise<PendingInvitation[]> {
  const { data } = await apiFetch<{ data: PendingInvitation[] }>(
    '/invitations',
    token,
    { signal }
  );
  return data;
}

export async function acceptInvitation(
  token: string,
  inviteToken: string
): Promise<void> {
  await apiFetch(`/invitations/token/${inviteToken}/accept`, token, {
    method: 'POST'
  });
}

export async function declineInvitation(
  token: string,
  inviteToken: string
): Promise<void> {
  await apiFetch(`/invitations/token/${inviteToken}/decline`, token, {
    method: 'POST'
  });
}

export async function getInvitationByToken(inviteToken: string): Promise<{
  id: string;
  email: string;
  role: string;
  token: string;
  dateExpires: string;
  teamName: string;
  teamSlug: string;
  inviterName: string;
} | null> {
  const res = await fetch(`${API_BASE}/invitations/token/${inviteToken}`);
  if (!res.ok) {
    return null;
  }
  const { data } = await res.json();
  return data;
}
