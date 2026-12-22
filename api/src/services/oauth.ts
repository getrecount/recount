import { createHash, randomBytes } from 'node:crypto';
import type { Response } from 'express';
import { and, desc, eq, gt, inArray, isNotNull, isNull, lt } from 'drizzle-orm';
import type { InferSelectModel } from 'drizzle-orm';
import {
  oauthAccessTokens,
  oauthAuthorizations,
  oauthClients,
  oauthGrants,
  users
} from 'db';
import type {
  AuthorizationParams,
  OAuthServerProvider
} from '@modelcontextprotocol/sdk/server/auth/provider.js';
import type { AuthInfo } from '@modelcontextprotocol/sdk/server/auth/types.js';
import type {
  OAuthClientInformationFull,
  OAuthTokenRevocationRequest,
  OAuthTokens
} from '@modelcontextprotocol/sdk/shared/auth.js';
import {
  InvalidClientMetadataError,
  InvalidGrantError,
  InvalidScopeError,
  InvalidTargetError,
  InvalidTokenError,
  OAuthError
} from '@modelcontextprotocol/sdk/server/auth/errors.js';

import ApiError from '@/ApiError';
import logger from './logger';
import db from './database';

// OAuth 2.1 authorization server for the MCP endpoint. The MCP SDK's
// mcpAuthRouter handles the protocol; this stores clients, codes and tokens.
//
//   1. The client registers (/register); open to anyone.
//   2. /authorize saves the request and redirects to the dashboard's consent page.
//   3. The signed-in user approves and is redirected back with a code.
//   4. /token exchanges the code (with PKCE) for access and refresh tokens: a grant.
//
// Codes, tokens and client secrets are random and stored only as hashes.

type User = InferSelectModel<typeof users>;

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

// Long enough to sign in with an emailed code on the way.
export const AUTHORIZATION_TTL_MS = 30 * MINUTE;
export const CODE_TTL_MS = 5 * MINUTE;
export const ACCESS_TOKEN_TTL_MS = 60 * MINUTE;
// Sliding: an app in use stays connected.
export const REFRESH_TOKEN_TTL_MS = 30 * DAY;

export const MCP_SCOPE = 'mcp:read';

const API_URL = new URL(process.env.API_URL ?? 'http://localhost:8080');
const DASHBOARD_URL = process.env.DASHBOARD_URL ?? 'http://localhost:5173';

export const ISSUER_URL = API_URL;
export const MCP_URL = new URL('/mcp', API_URL);

const sha256 = (value: string) =>
  createHash('sha256').update(value).digest('hex');

// Incoming secrets are hashed before the SDK compares them
// (middleware/mcpAuth.ts). A plain hash is enough for 32 random bytes.
export const hashClientSecret = sha256;
const newToken = () => randomBytes(32).toString('base64url');

// ---------------------------------------------------------------------------
// Clients

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);
const BLOCKED_SCHEMES = new Set([
  'javascript:',
  'data:',
  'vbscript:',
  'file:',
  'blob:'
]);

// Allowed: https anywhere; plain http only to loopback (local desktop apps); or a
// custom scheme (cursor://...).
export function isAllowedRedirectUri(uri: string): boolean {
  let url: URL;
  try {
    url = new URL(uri);
  } catch {
    return false;
  }
  if (url.hash || BLOCKED_SCHEMES.has(url.protocol)) {
    return false;
  }
  if (url.protocol === 'http:') {
    return LOOPBACK_HOSTS.has(url.hostname);
  }
  return true;
}

const MAX_REDIRECT_URIS = 10;
const MAX_CLIENT_NAME = 100;

async function getClient(
  clientId: string
): Promise<OAuthClientInformationFull | undefined> {
  const [row] = await db
    .select({ info: oauthClients.info })
    .from(oauthClients)
    .where(eq(oauthClients.id, clientId))
    .limit(1);
  return row?.info as OAuthClientInformationFull | undefined;
}

async function registerClient(
  client: Omit<OAuthClientInformationFull, 'client_id' | 'client_id_issued_at'>
): Promise<OAuthClientInformationFull> {
  const full = client as OAuthClientInformationFull;
  const uris = full.redirect_uris;
  if (uris.length === 0 || uris.length > MAX_REDIRECT_URIS) {
    throw new InvalidClientMetadataError(
      `Between 1 and ${MAX_REDIRECT_URIS} redirect_uris are needed`
    );
  }
  const refused = uris.find((uri) => !isAllowedRedirectUri(uri));
  if (refused) {
    throw new InvalidClientMetadataError(
      `redirect_uri not allowed: ${refused} (https, http to localhost, or an app's own scheme)`
    );
  }
  if (full.scope && !full.scope.split(' ').every((s) => s === MCP_SCOPE)) {
    throw new InvalidClientMetadataError(
      `Only "${MCP_SCOPE}" can be asked for`
    );
  }

  // Only what's used is kept.
  const info: OAuthClientInformationFull = {
    client_id: full.client_id,
    client_id_issued_at: full.client_id_issued_at,
    client_secret: full.client_secret,
    client_secret_expires_at: full.client_secret_expires_at,
    redirect_uris: uris,
    client_name:
      full.client_name?.trim().slice(0, MAX_CLIENT_NAME) || undefined,
    // The SDK only reads the secret from the body, so say so regardless of
    // what was requested.
    token_endpoint_auth_method:
      full.token_endpoint_auth_method === 'none'
        ? 'none'
        : 'client_secret_post',
    grant_types: ['authorization_code', 'refresh_token'],
    response_types: ['code'],
    scope: MCP_SCOPE
  };
  const stored: OAuthClientInformationFull = {
    ...info,
    client_secret: info.client_secret && hashClientSecret(info.client_secret)
  };
  await db.insert(oauthClients).values({
    id: info.client_id,
    info: stored as unknown as Record<string, unknown>
  });
  // The only time the plaintext secret is returned.
  return info;
}

// ---------------------------------------------------------------------------
// Authorizing

function checkResource(resource: URL | undefined) {
  if (resource && !sameResource(resource, MCP_URL)) {
    throw new InvalidTargetError(`Unknown resource: ${resource.href}`);
  }
}

// Matches the SDK's comparison: ignores a fragment and one trailing slash.
function sameResource(a: URL, b: URL): boolean {
  const plain = (url: URL) => {
    const copy = new URL(url.href);
    copy.hash = '';
    return copy.href.replace(/\/$/, '');
  };
  return plain(a) === plain(b);
}

function checkScopes(scopes: string[] | undefined): string[] {
  const asked = (scopes ?? []).filter(Boolean);
  if (asked.some((scope) => scope !== MCP_SCOPE)) {
    throw new InvalidScopeError(`Only "${MCP_SCOPE}" can be asked for`);
  }
  return [MCP_SCOPE];
}

async function authorize(
  client: OAuthClientInformationFull,
  params: AuthorizationParams,
  res: Response
): Promise<void> {
  checkResource(params.resource);
  const scopes = checkScopes(params.scopes);
  const now = new Date();
  const [request] = await db
    .insert(oauthAuthorizations)
    .values({
      client: client.client_id,
      redirectUri: params.redirectUri,
      codeChallenge: params.codeChallenge,
      scopes,
      state: params.state ?? null,
      dateCreated: now,
      dateExpires: new Date(now.getTime() + AUTHORIZATION_TTL_MS)
    })
    .returning({ id: oauthAuthorizations.id });
  const consent = new URL('/-/oauth-consent', DASHBOARD_URL);
  consent.searchParams.set('request', request.id);
  res.redirect(302, consent.href);
}

// Includes iss (RFC 9207) so a client talking to several servers can't be
// tricked into sending one's code to another.
function backToClient(
  redirectUri: string,
  state: string | null,
  params: Record<string, string>
): string {
  const url = new URL(redirectUri);
  for (const [key, value] of Object.entries(params)) {
    url.searchParams.set(key, value);
  }
  if (state) {
    url.searchParams.set('state', state);
  }
  url.searchParams.set('iss', ISSUER_URL.href);
  return url.href;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function pending(requestId: string, now: Date) {
  return and(
    eq(oauthAuthorizations.id, requestId),
    isNull(oauthAuthorizations.user),
    gt(oauthAuthorizations.dateExpires, now)
  );
}

export type ConsentRequest = {
  // Self-chosen at registration, so untrusted.
  clientName: string | null;
  // Shown so the user can see who's really asking.
  redirectHost: string;
};

// Not found if expired, already answered, or nonexistent.
export async function getConsentRequest(
  requestId: string,
  now: Date = new Date()
): Promise<ConsentRequest> {
  const notFound = new ApiError(
    'NotFound',
    'This request to connect has expired. Start connecting again from the app.'
  );
  if (!UUID.test(requestId)) {
    throw notFound;
  }
  const [row] = await db
    .select({
      redirectUri: oauthAuthorizations.redirectUri,
      info: oauthClients.info
    })
    .from(oauthAuthorizations)
    .innerJoin(oauthClients, eq(oauthClients.id, oauthAuthorizations.client))
    .where(pending(requestId, now))
    .limit(1);
  if (!row) {
    throw notFound;
  }
  const info = row.info as OAuthClientInformationFull;
  return {
    clientName: info.client_name?.trim() || null,
    redirectHost: redirectHost(row.redirectUri)
  };
}

function redirectHost(uri: string): string {
  const url = new URL(uri);
  return url.host || url.protocol.replace(/:$/, '');
}

export async function approveConsentRequest(
  requestId: string,
  userId: string,
  now: Date = new Date()
): Promise<{ redirectTo: string }> {
  if (!UUID.test(requestId)) {
    throw expiredRequest();
  }
  const code = newToken();
  // Single answer: the first request wins.
  const [approved] = await db
    .update(oauthAuthorizations)
    .set({
      user: userId,
      codeHash: sha256(code),
      dateExpires: new Date(now.getTime() + CODE_TTL_MS)
    })
    .where(pending(requestId, now))
    .returning();
  if (!approved) {
    throw expiredRequest();
  }
  return {
    redirectTo: backToClient(approved.redirectUri, approved.state, { code })
  };
}

export async function denyConsentRequest(
  requestId: string,
  now: Date = new Date()
): Promise<{ redirectTo: string }> {
  if (!UUID.test(requestId)) {
    throw expiredRequest();
  }
  const [denied] = await db
    .delete(oauthAuthorizations)
    .where(pending(requestId, now))
    .returning();
  if (!denied) {
    throw expiredRequest();
  }
  return {
    redirectTo: backToClient(denied.redirectUri, denied.state, {
      error: 'access_denied',
      error_description: 'The user did not allow access'
    })
  };
}

function expiredRequest() {
  return new ApiError(
    'BadRequest',
    'This request to connect has expired. Start connecting again from the app.'
  );
}

// ---------------------------------------------------------------------------
// Tokens

function liveCode(client: OAuthClientInformationFull, code: string, now: Date) {
  return and(
    eq(oauthAuthorizations.codeHash, sha256(code)),
    eq(oauthAuthorizations.client, client.client_id),
    isNull(oauthAuthorizations.dateConsumed),
    gt(oauthAuthorizations.dateExpires, now)
  );
}

function badCode() {
  return new InvalidGrantError('Invalid or expired authorization code');
}

// A replayed code revokes whatever it was exchanged for (RFC 6749 4.1.2).
// Detected while the used code is still stored, until its expiry.
async function revokeIfReplayed(
  client: OAuthClientInformationFull,
  code: string
): Promise<void> {
  const [replayed] = await db
    .select({ grant: oauthAuthorizations.grant })
    .from(oauthAuthorizations)
    .where(
      and(
        eq(oauthAuthorizations.codeHash, sha256(code)),
        eq(oauthAuthorizations.client, client.client_id),
        isNotNull(oauthAuthorizations.dateConsumed),
        isNotNull(oauthAuthorizations.grant)
      )
    )
    .limit(1);
  if (replayed?.grant) {
    await db.delete(oauthGrants).where(eq(oauthGrants.id, replayed.grant));
    logger.warn('OAuth code used twice: its grant revoked', {
      clientId: client.client_id
    });
  }
}

async function challengeForAuthorizationCode(
  client: OAuthClientInformationFull,
  code: string
): Promise<string> {
  const [row] = await db
    .select({ codeChallenge: oauthAuthorizations.codeChallenge })
    .from(oauthAuthorizations)
    .where(liveCode(client, code, new Date()))
    .limit(1);
  if (!row) {
    await revokeIfReplayed(client, code);
    throw badCode();
  }
  return row.codeChallenge;
}

type Executor = Pick<typeof db, 'insert'>;

async function issueAccessToken(
  executor: Executor,
  grantId: string,
  now: Date
): Promise<{ token: string; expiresIn: number }> {
  const token = newToken();
  await executor.insert(oauthAccessTokens).values({
    tokenHash: sha256(token),
    grant: grantId,
    dateExpires: new Date(now.getTime() + ACCESS_TOKEN_TTL_MS)
  });
  return { token, expiresIn: ACCESS_TOKEN_TTL_MS / 1000 };
}

function tokensResponse(
  access: { token: string; expiresIn: number },
  refreshToken: string,
  scopes: string[]
): OAuthTokens {
  return {
    access_token: access.token,
    token_type: 'Bearer',
    expires_in: access.expiresIn,
    refresh_token: refreshToken,
    scope: scopes.join(' ')
  };
}

// PKCE is checked by the SDK beforehand, via challengeForAuthorizationCode.
export async function exchangeAuthorizationCode(
  client: OAuthClientInformationFull,
  code: string,
  _codeVerifier?: string,
  redirectUri?: string,
  resource?: URL,
  now: Date = new Date()
): Promise<OAuthTokens> {
  checkResource(resource);
  const tokens = await db.transaction(async (tx) => {
    // Single use: the first request wins.
    const [consumed] = await tx
      .update(oauthAuthorizations)
      .set({ dateConsumed: now })
      .where(liveCode(client, code, now))
      .returning();
    if (!consumed || !consumed.user) {
      return null;
    }
    if (redirectUri !== undefined && redirectUri !== consumed.redirectUri) {
      throw new InvalidGrantError(
        'redirect_uri does not match the one authorized'
      );
    }

    await tx
      .update(oauthClients)
      .set({ dateLastAuthorized: now })
      .where(eq(oauthClients.id, client.client_id));

    const refreshToken = newToken();
    const [grant] = await tx
      .insert(oauthGrants)
      .values({
        client: client.client_id,
        user: consumed.user,
        scopes: consumed.scopes,
        refreshTokenHash: sha256(refreshToken),
        dateCreated: now,
        dateRefreshExpires: new Date(now.getTime() + REFRESH_TOKEN_TTL_MS),
        dateLastUsed: now
      })
      .returning({ id: oauthGrants.id });
    await tx
      .update(oauthAuthorizations)
      .set({ grant: grant.id })
      .where(eq(oauthAuthorizations.id, consumed.id));
    const access = await issueAccessToken(tx, grant.id, now);
    return tokensResponse(access, refreshToken, consumed.scopes);
  });
  if (!tokens) {
    // Lost the race, or replayed.
    await revokeIfReplayed(client, code);
    throw badCode();
  }
  return tokens;
}

// Rotates the refresh token. Reuse of an old one revokes the grant
// (RFC 9700 4.14.2), so a client sending one refresh twice concurrently is
// disconnected too.
export async function exchangeRefreshToken(
  client: OAuthClientInformationFull,
  refreshToken: string,
  scopes?: string[],
  resource?: URL,
  now: Date = new Date()
): Promise<OAuthTokens> {
  checkResource(resource);
  if (scopes) {
    checkScopes(scopes);
  }
  const next = newToken();
  const presented = sha256(refreshToken);
  const tokens = await db.transaction(async (tx) => {
    const [grant] = await tx
      .update(oauthGrants)
      .set({
        refreshTokenHash: sha256(next),
        previousRefreshTokenHash: presented,
        dateRefreshExpires: new Date(now.getTime() + REFRESH_TOKEN_TTL_MS),
        dateLastUsed: now
      })
      .where(
        and(
          eq(oauthGrants.refreshTokenHash, presented),
          eq(oauthGrants.client, client.client_id),
          gt(oauthGrants.dateRefreshExpires, now)
        )
      )
      .returning();
    if (!grant) {
      return null;
    }
    const access = await issueAccessToken(tx, grant.id, now);
    return tokensResponse(access, next, grant.scopes);
  });
  if (tokens) {
    return tokens;
  }

  const [reused] = await db
    .delete(oauthGrants)
    .where(
      and(
        eq(oauthGrants.previousRefreshTokenHash, presented),
        eq(oauthGrants.client, client.client_id)
      )
    )
    .returning({ id: oauthGrants.id });
  if (reused) {
    logger.warn('OAuth refresh token used twice: its grant revoked', {
      clientId: client.client_id
    });
  }
  throw new InvalidGrantError('Invalid or expired refresh token');
}

// Throttles last-used writes.
const LAST_USED_EVERY_MS = 10 * MINUTE;

// The user rides along in extra for the MCP route.
export async function verifyAccessToken(
  token: string,
  now: Date = new Date()
): Promise<AuthInfo> {
  const [row] = await db
    .select({
      dateExpires: oauthAccessTokens.dateExpires,
      grant: oauthGrants,
      user: users
    })
    .from(oauthAccessTokens)
    .innerJoin(oauthGrants, eq(oauthGrants.id, oauthAccessTokens.grant))
    .innerJoin(users, eq(users.id, oauthGrants.user))
    .where(
      and(
        eq(oauthAccessTokens.tokenHash, sha256(token)),
        gt(oauthAccessTokens.dateExpires, now)
      )
    )
    .limit(1);
  if (!row) {
    throw new InvalidTokenError('Invalid or expired access token');
  }

  const lastUsed = row.grant.dateLastUsed?.getTime() ?? 0;
  if (now.getTime() - lastUsed > LAST_USED_EVERY_MS) {
    await db
      .update(oauthGrants)
      .set({ dateLastUsed: now })
      .where(eq(oauthGrants.id, row.grant.id));
  }

  return {
    token,
    clientId: row.grant.client,
    scopes: row.grant.scopes,
    expiresAt: Math.floor(row.dateExpires.getTime() / 1000),
    resource: MCP_URL,
    extra: { user: row.user }
  };
}

export function userFromAuthInfo(auth: AuthInfo | undefined): User | null {
  return (auth?.extra?.user as User | undefined) ?? null;
}

// Revoking a refresh token revokes the grant; an access token, just itself.
async function revokeToken(
  client: OAuthClientInformationFull,
  request: OAuthTokenRevocationRequest
): Promise<void> {
  const hash = sha256(request.token);
  const ownGrants = db
    .select({ id: oauthGrants.id })
    .from(oauthGrants)
    .where(eq(oauthGrants.client, client.client_id));
  await db
    .delete(oauthAccessTokens)
    .where(
      and(
        eq(oauthAccessTokens.tokenHash, hash),
        inArray(oauthAccessTokens.grant, ownGrants)
      )
    );
  await db
    .delete(oauthGrants)
    .where(
      and(
        eq(oauthGrants.refreshTokenHash, hash),
        eq(oauthGrants.client, client.client_id)
      )
    );
}

// The SDK turns non-OAuthErrors into a bare 500 without logging.
function logged<Args extends unknown[], T>(
  name: string,
  fn: (...args: Args) => Promise<T>
): (...args: Args) => Promise<T> {
  return async (...args) => {
    try {
      return await fn(...args);
    } catch (err) {
      if (!(err instanceof OAuthError)) {
        logger.error(`OAuth ${name} failed`, { err });
      }
      throw err;
    }
  };
}

export const oauthProvider: OAuthServerProvider = {
  clientsStore: {
    getClient: logged('getClient', getClient),
    registerClient: logged('registerClient', registerClient)
  },
  authorize: logged('authorize', authorize),
  challengeForAuthorizationCode: logged(
    'challengeForAuthorizationCode',
    challengeForAuthorizationCode
  ),
  exchangeAuthorizationCode: logged(
    'exchangeAuthorizationCode',
    (client, code, verifier, redirectUri, resource) =>
      exchangeAuthorizationCode(client, code, verifier, redirectUri, resource)
  ),
  exchangeRefreshToken: logged(
    'exchangeRefreshToken',
    (client, token, scopes, resource) =>
      exchangeRefreshToken(client, token, scopes, resource)
  ),
  verifyAccessToken: logged('verifyAccessToken', (token: string) =>
    verifyAccessToken(token)
  ),
  revokeToken: logged('revokeToken', revokeToken)
};

// ---------------------------------------------------------------------------
// Connected apps

export type Connection = {
  id: string;
  clientName: string | null;
  dateCreated: Date;
  dateLastUsed: Date | null;
};

// Lapsed grants aren't connected, whether swept yet or not.
export async function listConnections(
  userId: string,
  now: Date = new Date()
): Promise<Connection[]> {
  const rows = await db
    .select({
      id: oauthGrants.id,
      info: oauthClients.info,
      dateCreated: oauthGrants.dateCreated,
      dateLastUsed: oauthGrants.dateLastUsed
    })
    .from(oauthGrants)
    .innerJoin(oauthClients, eq(oauthClients.id, oauthGrants.client))
    .where(
      and(eq(oauthGrants.user, userId), gt(oauthGrants.dateRefreshExpires, now))
    )
    .orderBy(desc(oauthGrants.dateCreated));
  return rows.map(({ info, ...row }) => ({
    ...row,
    clientName: (info as OAuthClientInformationFull).client_name?.trim() || null
  }));
}

export async function removeConnection(
  userId: string,
  grantId: string
): Promise<void> {
  if (!UUID.test(grantId)) {
    throw new ApiError('NotFound', 'Connection not found');
  }
  const [removed] = await db
    .delete(oauthGrants)
    .where(and(eq(oauthGrants.id, grantId), eq(oauthGrants.user, userId)))
    .returning({ id: oauthGrants.id });
  if (!removed) {
    throw new ApiError('NotFound', 'Connection not found');
  }
}

// ---------------------------------------------------------------------------
// Sweeping

// Removes expired requests, codes, tokens and grants, and clients not
// authorized within a day (registration is open, so they pile up). Returns
// counts.
export async function sweepOAuth(now: Date = new Date()) {
  const authorizations = await db
    .delete(oauthAuthorizations)
    .where(lt(oauthAuthorizations.dateExpires, now))
    .returning({ id: oauthAuthorizations.id });
  const accessTokens = await db
    .delete(oauthAccessTokens)
    .where(lt(oauthAccessTokens.dateExpires, now))
    .returning({ hash: oauthAccessTokens.tokenHash });
  const grants = await db
    .delete(oauthGrants)
    .where(lt(oauthGrants.dateRefreshExpires, now))
    .returning({ id: oauthGrants.id });
  const clients = await db
    .delete(oauthClients)
    .where(
      and(
        isNull(oauthClients.dateLastAuthorized),
        lt(oauthClients.dateCreated, new Date(now.getTime() - DAY))
      )
    )
    .returning({ id: oauthClients.id });
  return {
    authorizations: authorizations.length,
    accessTokens: accessTokens.length,
    grants: grants.length,
    clients: clients.length
  };
}

const SWEEP_EVERY_MS = 60 * MINUTE;

export function startOAuthSweep(): () => void {
  const timer = setInterval(() => {
    sweepOAuth().catch((err) => logger.error('OAuth sweep failed', { err }));
  }, SWEEP_EVERY_MS);
  timer.unref();
  return () => clearInterval(timer);
}
