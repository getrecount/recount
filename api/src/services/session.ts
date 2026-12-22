import type { CookieOptions, Request, Response } from 'express';
import type { InferSelectModel } from 'drizzle-orm';
import type { users } from 'db';

import { PORTAL_ROOT_DOMAIN } from '@/utils/portalUrls';
import { isAllowedOrigin } from './allowedOrigins';
import { findSession } from './auth';

export type SessionUser = InferSelectModel<typeof users>;

// Override when another deployment shares the cookie domain.
const COOKIE_NAME = process.env.SESSION_COOKIE_NAME ?? 'recount_session';
// Kept through sign-out: it's what lets this browser request a code when
// someone else has used up the address's limit.
const DEVICE_COOKIE_NAME = process.env.DEVICE_COOKIE_NAME ?? 'recount_device';
// Shared across the app and every portal subdomain, so one sign-in covers
// them. Unset locally.
const COOKIE_DOMAIN = PORTAL_ROOT_DOMAIN;

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

// From Origin; requests without one are treated as the API's own.
function pageHost(req: Request): string {
  const origin = req.get('origin');
  if (origin) {
    try {
      return new URL(origin).hostname;
    } catch {
      // Not a URL: fall through.
    }
  }
  return req.hostname;
}

// On our own hosts, one cookie shared across the domain: the app, API and
// portal subdomains are one site.
//
// On any other host the API is cross-site, so the cookie must be partitioned
// (CHIPS), giving each host its own session. Safari supports this from 26.2;
// before that the sign-in form warns.
function cookieOptions(req: Request): CookieOptions {
  const host = pageHost(req);
  const base = { httpOnly: true, path: '/' } as const;

  if (
    COOKIE_DOMAIN &&
    (host === COOKIE_DOMAIN || host.endsWith(`.${COOKIE_DOMAIN}`))
  ) {
    return {
      ...base,
      secure: true,
      sameSite: 'lax',
      domain: COOKIE_DOMAIN
    };
  }
  // Local development: no domain to share.
  if (host === req.hostname) {
    return {
      ...base,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'lax'
    };
  }
  return { ...base, secure: true, sameSite: 'none', partitioned: true };
}

export function setSessionCookie(
  req: Request,
  res: Response,
  token: string,
  expires: Date
): void {
  res.cookie(COOKIE_NAME, token, { ...cookieOptions(req), expires });
}

export function clearSessionCookie(req: Request, res: Response): void {
  res.clearCookie(COOKIE_NAME, cookieOptions(req));
}

export function setDeviceCookie(
  req: Request,
  res: Response,
  token: string,
  expires: Date
): void {
  res.cookie(DEVICE_COOKIE_NAME, token, { ...cookieOptions(req), expires });
}

export function readSessionCookie(req: Request): string | null {
  return readCookie(req, COOKIE_NAME);
}

// Only from our pages; otherwise anyone could request codes against this
// browser's limit.
export async function getDeviceToken(req: Request): Promise<string | null> {
  const token = readCookie(req, DEVICE_COOKIE_NAME);
  return token && (await fromOurPages(req)) ? token : null;
}

function readCookie(req: Request, name: string): string | null {
  const header = req.headers.cookie;
  if (!header) {
    return null;
  }
  for (const part of header.split(';')) {
    const at = part.indexOf('=');
    if (at !== -1 && part.slice(0, at).trim() === name) {
      return part.slice(at + 1).trim() || null;
    }
  }
  return null;
}

// Reads are safe (CORS hides the response); mutations must come from our pages.
async function fromOurPages(req: Request): Promise<boolean> {
  if (SAFE_METHODS.has(req.method)) {
    return true;
  }
  const origin = req.get('origin');
  return !!origin && (await isAllowedOrigin(origin));
}

// The one place that knows how a request is authenticated.
export async function getSessionUser(
  req: Request
): Promise<SessionUser | null> {
  // A cookie on a request not from our pages is ignored.
  const token = readSessionCookie(req);
  if (!token || !(await fromOurPages(req))) {
    return null;
  }
  return findSession(token);
}
