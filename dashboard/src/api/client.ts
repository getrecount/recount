const API_BASE = import.meta.env.VITE_API_URL ?? 'http://localhost:8080';

export { API_BASE };

// Placeholder token: the session is an httpOnly cookie, so there's nothing to
// pass, but callers keep a uniform signature.
export const SESSION_COOKIE_TOKEN = 'session-cookie';

// Called on a 401 for a cookie-session request.
let onUnauthorized: (() => void) | null = null;
export function setUnauthorizedHandler(handler: (() => void) | null): void {
  onUnauthorized = handler;
}

// Under /teams so a slug can't collide with top-level routes (/auth, /mcp).
export function teamApiPath(teamSlug: string): string {
  return `/teams/${teamSlug}`;
}

export function projectApiPath(teamSlug: string, projectSlug: string): string {
  return `${teamApiPath(teamSlug)}/projects/${projectSlug}`;
}

// /portal/<team>/<portal>, plus /projects/<slug> for project data.
// `portalSlug` is `<portal>` or `<portal>/<project>` (see useRouteSlugs).
export function portalApiPath(teamSlug: string, portalSlug: string): string {
  const [portal, project] = portalSlug.split('/');
  return project
    ? `/portal/${teamSlug}/${portal}/projects/${project}`
    : `/portal/${teamSlug}/${portal}`;
}

export class ApiError extends Error {
  status: number;
  constructor(status: number, message?: string) {
    super(message ?? `API error: ${status}`);
    this.status = status;
  }
}

async function parseApiError(res: Response): Promise<ApiError> {
  try {
    const body = await res.json();
    const message = body?.error?.message;
    if (typeof message === 'string' && message.length > 0) {
      return new ApiError(res.status, message);
    }
  } catch {
    // ignore parse failure
  }
  return new ApiError(res.status);
}

export async function apiFetch<T>(
  path: string,
  token: string,
  options?: RequestInit
): Promise<T> {
  // Let the browser set FormData's Content-Type, with its multipart boundary.
  const isFormData = options?.body instanceof FormData;
  const viaCookie = token === SESSION_COOKIE_TOKEN;
  const res = await fetch(`${API_BASE}${path}`, {
    ...options,
    ...(viaCookie ? { credentials: 'include' as const } : {}),
    headers: {
      ...(isFormData ? {} : { 'Content-Type': 'application/json' }),
      ...(viaCookie ? {} : { Authorization: `Bearer ${token}` }),
      ...options?.headers
    }
  });

  if (!res.ok) {
    if (viaCookie && res.status === 401) {
      onUnauthorized?.();
    }
    throw await parseApiError(res);
  }

  if (res.status === 204 || res.headers.get('content-length') === '0') {
    return undefined as T;
  }

  return res.json();
}
