import { apiFetch, SESSION_COOKIE_TOKEN } from './client';
import type { Me } from './users';

// Email-code sign-in (api/src/services/auth.ts). Verifying sets the session
// cookie and signing out clears it.

// portalSlug brands the email with that portal.
export async function requestSignInCode(
  email: string,
  portalSlug?: string
): Promise<{ attemptId: string }> {
  const { data } = await apiFetch<{ data: { attemptId: string } }>(
    '/auth/code',
    SESSION_COOKIE_TOKEN,
    { method: 'POST', body: JSON.stringify({ email, portalSlug }) }
  );
  return data;
}

export type VerifyResult =
  | { status: 'signed_in'; user: Omit<Me, 'ownedTeams'> }
  // Right code but no account: ask for a name and verify again.
  | { status: 'profile_required' };

export async function verifySignInCode(input: {
  attemptId: string;
  code: string;
  firstName?: string;
  lastName?: string;
}): Promise<VerifyResult> {
  const { data } = await apiFetch<{ data: VerifyResult }>(
    '/auth/verify',
    SESSION_COOKIE_TOKEN,
    { method: 'POST', body: JSON.stringify(input) }
  );
  return data;
}

export async function signOut(): Promise<void> {
  await apiFetch('/auth/sign-out', SESSION_COOKIE_TOKEN, { method: 'POST' });
}
