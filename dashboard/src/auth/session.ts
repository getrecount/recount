import { useCallback, useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';

import {
  ApiError,
  SESSION_COOKIE_TOKEN,
  setUnauthorizedHandler
} from '@/api/client';
import { signOut as signOutRequest } from '@/api/auth';
import { queryKeys } from '@/api/queryKeys';
import { getSelf, type Me } from '@/api/users';
import type { AuthState, AuthUser, SignOut } from './types';

// The session cookie is httpOnly; only the API can say whether there is one.

const SIGN_IN_PATH = '/-/sign-in';
const REDIRECT_PARAM = 'redirect';

// Only a 401 means signed out. Other failures retry indefinitely rather than
// send someone with a good session to sign in.
const sessionQuery = {
  queryKey: queryKeys.session(),
  queryFn: async ({ signal }: { signal: AbortSignal }): Promise<Me | null> => {
    try {
      return await getSelf(SESSION_COOKIE_TOKEN, signal);
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        return null;
      }
      throw err;
    }
  },
  staleTime: 5 * 60_000,
  retry: true
};

// True while the session check keeps failing with no answer yet.
export function useSessionUnreachable(): boolean {
  const { isPending, failureCount } = useQuery(sessionQuery);
  return isPending && failureCount >= 2;
}

const getToken = async () => SESSION_COOKIE_TOKEN;

export function useAuth(): AuthState {
  const { data, isPending } = useQuery(sessionQuery);
  return { isLoaded: !isPending, isSignedIn: !!data, getToken };
}

export function useUser(): { user: AuthUser | null } {
  const { data } = useQuery(sessionQuery);
  const user = useMemo<AuthUser | null>(() => {
    if (!data) {
      return null;
    }
    return {
      firstName: data.firstName,
      lastName: data.lastName,
      fullName: `${data.firstName} ${data.lastName}`.trim() || null,
      email: data.email,
      emails: [data.email],
      imageUrl: null
    };
  }, [data]);
  return { user };
}

// Full page load afterwards, so nothing of the app stays in memory. In-flight
// 401s until then are ignored. Throws if the session couldn't be ended,
// rather than show a sign-in page over a live session.
export function useSignOut(): SignOut {
  return useCallback(async (options) => {
    await signOutRequest();
    setUnauthorizedHandler(null);
    window.location.assign(options?.redirectUrl ?? SIGN_IN_PATH);
  }, []);
}

export function signInUrl(from: string): string {
  return `${SIGN_IN_PATH}?${REDIRECT_PARAM}=${encodeURIComponent(from)}`;
}

// Only a path on this origin, parsed as the browser would (it drops tabs and
// newlines: "/<tab>/evil.example" is "//evil.example").
export function signInRedirectTarget(
  search: string = window.location.search
): string {
  const target = new URLSearchParams(search).get(REDIRECT_PARAM);
  if (!target || !target.startsWith('/')) {
    return '/';
  }
  // Anything resolving off this stand-in origin was never just a path.
  const here = 'https://here.invalid';
  let url: URL;
  try {
    url = new URL(target, here);
  } catch {
    return '/';
  }
  if (url.origin !== here || url.pathname.startsWith(SIGN_IN_PATH)) {
    return '/';
  }
  return url.pathname + url.search + url.hash;
}
