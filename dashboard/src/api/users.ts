import { apiFetch } from './client';

// Raised by a plugin for an owned team. With a `resolution`, it's resolved
// during deletion; without, it must be dealt with first.
export type AccountDeletionBlocker = {
  message: string;
  resolution: string | null;
};

export type OwnedTeamEligibility = {
  teamId: string;
  teamName: string;
  projectCount: number;
  memberCount: number;
  blockers: AccountDeletionBlocker[];
};

export type Me = {
  id: string;
  firstName: string;
  lastName: string;
  email: string;
  dateCreated: string;
  ownedTeams: OwnedTeamEligibility[];
};

export async function getSelf(
  token: string,
  signal?: AbortSignal
): Promise<Me> {
  const { data } = await apiFetch<{ data: Me }>('/users/self', token, {
    signal
  });
  return data;
}

export async function updateSelf(
  token: string,
  firstName: string,
  lastName: string
): Promise<Me> {
  const { data } = await apiFetch<{ data: Me }>('/users/self', token, {
    method: 'PATCH',
    body: JSON.stringify({ firstName, lastName })
  });
  return data;
}

// `resolveBlockers` resolves every blocker that has a resolution.
export async function deleteAccount(
  token: string,
  resolveBlockers: boolean
): Promise<void> {
  await apiFetch('/users/self', token, {
    method: 'DELETE',
    body: JSON.stringify({ resolveBlockers })
  });
}
