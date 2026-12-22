// Against PGlite with the real migrations. The last block runs the SDK's
// handlers over HTTP, as a client would.
import { createHash, randomBytes } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import express from 'express';
import type { Response } from 'express';
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  test,
  vi
} from 'vitest';
import * as schema from 'db';
import type { OAuthClientInformationFull } from '@modelcontextprotocol/sdk/shared/auth.js';

vi.mock('./database', async () =>
  (await import('@/test/database')).mockDatabase()
);

const { default: db } = await import('./database');
const {
  ACCESS_TOKEN_TTL_MS,
  AUTHORIZATION_TTL_MS,
  CODE_TTL_MS,
  MCP_SCOPE,
  MCP_URL,
  REFRESH_TOKEN_TTL_MS,
  approveConsentRequest,
  denyConsentRequest,
  exchangeAuthorizationCode,
  exchangeRefreshToken,
  getConsentRequest,
  hashClientSecret,
  isAllowedRedirectUri,
  listConnections,
  oauthProvider,
  removeConnection,
  sweepOAuth,
  verifyAccessToken
} = await import('./oauth');

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const REDIRECT = 'https://claude.ai/api/mcp/auth_callback';

const store = oauthProvider.clientsStore;

beforeEach(async () => {
  await db.delete(schema.oauthClients);
  await db.delete(schema.users);
});

async function user(email = 'jordan@example.com') {
  const [made] = await db
    .insert(schema.users)
    .values({ email, firstName: 'Jordan', lastName: 'Lee' })
    .returning();
  return made;
}

async function client(
  overrides: Partial<OAuthClientInformationFull> = {}
): Promise<OAuthClientInformationFull> {
  return store.registerClient!({
    client_id: `client-${randomBytes(4).toString('hex')}`,
    client_name: 'Claude',
    redirect_uris: [REDIRECT],
    token_endpoint_auth_method: 'client_secret_post',
    client_secret: 'secret',
    ...overrides
  } as OAuthClientInformationFull);
}

const challengeFor = (verifier: string) =>
  createHash('sha256').update(verifier).digest('base64url');

// Returns the saved request id, from the redirect.
async function startAuthorizing(
  forClient: OAuthClientInformationFull,
  options: { state?: string; scopes?: string[]; resource?: URL } = {}
) {
  let location = '';
  const res = {
    redirect: (_status: number, url: string) => {
      location = url;
    }
  } as unknown as Response;
  await oauthProvider.authorize(
    forClient,
    {
      redirectUri: REDIRECT,
      codeChallenge: challengeFor('verifier'),
      state: options.state,
      scopes: options.scopes,
      resource: options.resource
    },
    res
  );
  const url = new URL(location);
  expect(url.pathname).toBe('/-/oauth-consent');
  return url.searchParams.get('request')!;
}

// All the way to tokens: authorized, allowed, and the code traded in.
async function connect(forClient: OAuthClientInformationFull, userId: string) {
  const requestId = await startAuthorizing(forClient);
  const { redirectTo } = await approveConsentRequest(requestId, userId);
  const code = new URL(redirectTo).searchParams.get('code')!;
  return exchangeAuthorizationCode(forClient, code, undefined, REDIRECT);
}

describe('registering', () => {
  test('keeps the client, says its secret goes in the body, asks for mcp:read', async () => {
    const registered = await client({
      token_endpoint_auth_method: 'client_secret_basic'
    });
    expect(registered.token_endpoint_auth_method).toBe('client_secret_post');
    expect(registered.scope).toBe(MCP_SCOPE);
    expect(await store.getClient(registered.client_id)).toEqual({
      ...registered,
      client_secret: hashClientSecret('secret')
    });
  });

  test('hands the secret back as made, and keeps only its hash', async () => {
    const registered = await client();
    expect(registered.client_secret).toBe('secret');
    const [row] = await db.select().from(schema.oauthClients);
    expect(JSON.stringify(row.info)).not.toContain('"secret"');
  });

  test("keeps only what's used of what a client sends", async () => {
    const registered = await client({
      logo_uri: 'https://example.com/logo.png',
      contacts: ['someone@example.com'],
      jwks: { keys: [] },
      software_statement: 'eyJ...'
    });
    const kept = await store.getClient(registered.client_id);
    expect(Object.keys(kept!).sort()).toEqual(
      [
        'client_id',
        'client_name',
        'client_secret',
        'grant_types',
        'redirect_uris',
        'response_types',
        'scope',
        'token_endpoint_auth_method'
      ].sort()
    );
  });

  test('a public client stays public', async () => {
    const registered = await client({
      token_endpoint_auth_method: 'none',
      client_secret: undefined
    });
    expect(registered.token_endpoint_auth_method).toBe('none');
  });

  test('refuses somewhere a code could be stolen from', async () => {
    await expect(
      client({ redirect_uris: ['http://example.com/callback'] })
    ).rejects.toMatchObject({ errorCode: 'invalid_client_metadata' });
  });

  test('refuses scopes there are none of', async () => {
    await expect(client({ scope: 'mcp:write' })).rejects.toMatchObject({
      errorCode: 'invalid_client_metadata'
    });
  });

  test.each([
    ['https://claude.ai/api/mcp/auth_callback', true],
    ['http://localhost:33418/callback', true],
    ['http://127.0.0.1:5000/cb', true],
    ['cursor://anysphere.cursor-retrieval/oauth/callback', true],
    ['http://example.com/callback', false],
    ['javascript:alert(1)', false],
    ['data:text/html,hi', false],
    ['https://example.com/cb#fragment', false],
    ['not a url', false]
  ])('%s allowed: %s', (uri, allowed) => {
    expect(isAllowedRedirectUri(uri)).toBe(allowed);
  });
});

describe('authorizing', () => {
  test('sends them to consent, which shows who is asking', async () => {
    const claude = await client();
    const requestId = await startAuthorizing(claude);
    expect(await getConsentRequest(requestId)).toEqual({
      clientName: 'Claude',
      redirectHost: 'claude.ai'
    });
  });

  test('refuses another resource, and scopes there are none of', async () => {
    const claude = await client();
    await expect(
      startAuthorizing(claude, { resource: new URL('https://evil.example/') })
    ).rejects.toMatchObject({ errorCode: 'invalid_target' });
    await expect(
      startAuthorizing(claude, { scopes: ['admin'] })
    ).rejects.toMatchObject({ errorCode: 'invalid_scope' });
  });

  test('takes our resource, slash or not', async () => {
    const claude = await client();
    await expect(
      startAuthorizing(claude, { resource: new URL(`${MCP_URL.href}/`) })
    ).resolves.toBeTruthy();
  });

  test('allowing sends them back with a code and the state', async () => {
    const claude = await client();
    const jordan = await user();
    const requestId = await startAuthorizing(claude, { state: 'xyz' });
    const { redirectTo } = await approveConsentRequest(requestId, jordan.id);
    const url = new URL(redirectTo);
    expect(url.origin + url.pathname).toBe(REDIRECT);
    expect(url.searchParams.get('code')).toBeTruthy();
    expect(url.searchParams.get('state')).toBe('xyz');
    expect(url.searchParams.get('iss')).toBe('http://localhost:8080/');
  });

  test('a request is answered once', async () => {
    const claude = await client();
    const jordan = await user();
    const requestId = await startAuthorizing(claude);
    await approveConsentRequest(requestId, jordan.id);
    await expect(
      approveConsentRequest(requestId, jordan.id)
    ).rejects.toMatchObject({ name: 'BadRequest' });
    await expect(getConsentRequest(requestId)).rejects.toMatchObject({
      name: 'NotFound'
    });
  });

  test('a request left too long has expired', async () => {
    const claude = await client();
    const jordan = await user();
    const requestId = await startAuthorizing(claude);
    const late = new Date(Date.now() + AUTHORIZATION_TTL_MS + MINUTE);
    await expect(
      approveConsentRequest(requestId, jordan.id, late)
    ).rejects.toMatchObject({ name: 'BadRequest' });
  });

  test('saying no sends them back with access_denied, and the request goes', async () => {
    const claude = await client();
    const requestId = await startAuthorizing(claude, { state: 'xyz' });
    const { redirectTo } = await denyConsentRequest(requestId);
    const url = new URL(redirectTo);
    expect(url.searchParams.get('error')).toBe('access_denied');
    expect(url.searchParams.get('state')).toBe('xyz');
    expect(url.searchParams.get('iss')).toBe('http://localhost:8080/');
    await expect(getConsentRequest(requestId)).rejects.toMatchObject({
      name: 'NotFound'
    });
  });

  test("an id that isn't one is not found, not a database error", async () => {
    await expect(getConsentRequest('nope')).rejects.toMatchObject({
      name: 'NotFound'
    });
  });
});

describe('trading the code', () => {
  test('gives tokens that say whose they are', async () => {
    const claude = await client();
    const jordan = await user();
    const tokens = await connect(claude, jordan.id);
    expect(tokens).toMatchObject({
      token_type: 'Bearer',
      expires_in: ACCESS_TOKEN_TTL_MS / 1000,
      scope: MCP_SCOPE
    });
    const auth = await verifyAccessToken(tokens.access_token);
    expect(auth).toMatchObject({
      clientId: claude.client_id,
      scopes: [MCP_SCOPE],
      resource: MCP_URL
    });
    expect((auth.extra!.user as { id: string }).id).toBe(jordan.id);
  });

  test('a code is used once, by the client it was for, soon', async () => {
    const claude = await client();
    const other = await client();
    const jordan = await user();

    const first = await startAuthorizing(claude);
    const { redirectTo } = await approveConsentRequest(first, jordan.id);
    const code = new URL(redirectTo).searchParams.get('code')!;

    await expect(exchangeAuthorizationCode(other, code)).rejects.toMatchObject({
      errorCode: 'invalid_grant'
    });
    await expect(
      exchangeAuthorizationCode(
        claude,
        code,
        undefined,
        undefined,
        undefined,
        new Date(Date.now() + CODE_TTL_MS + MINUTE)
      )
    ).rejects.toMatchObject({ errorCode: 'invalid_grant' });
    await exchangeAuthorizationCode(claude, code);
    await expect(exchangeAuthorizationCode(claude, code)).rejects.toMatchObject(
      { errorCode: 'invalid_grant' }
    );
  });

  test('a code used again revokes what it was traded for', async () => {
    const claude = await client();
    const jordan = await user();
    const requestId = await startAuthorizing(claude);
    const { redirectTo } = await approveConsentRequest(requestId, jordan.id);
    const code = new URL(redirectTo).searchParams.get('code')!;
    const tokens = await exchangeAuthorizationCode(claude, code);

    // As the SDK asks first, before trading it in.
    await expect(
      oauthProvider.challengeForAuthorizationCode(claude, code)
    ).rejects.toMatchObject({ errorCode: 'invalid_grant' });

    expect(await listConnections(jordan.id)).toEqual([]);
    await expect(verifyAccessToken(tokens.access_token)).rejects.toMatchObject({
      errorCode: 'invalid_token'
    });
  });

  test('so does trading it in again', async () => {
    const claude = await client();
    const jordan = await user();
    const requestId = await startAuthorizing(claude);
    const { redirectTo } = await approveConsentRequest(requestId, jordan.id);
    const code = new URL(redirectTo).searchParams.get('code')!;
    await exchangeAuthorizationCode(claude, code);
    await expect(exchangeAuthorizationCode(claude, code)).rejects.toMatchObject(
      { errorCode: 'invalid_grant' }
    );
    expect(await listConnections(jordan.id)).toEqual([]);
  });

  test('the redirect_uri, if given, must be the one authorized', async () => {
    const claude = await client({
      redirect_uris: [REDIRECT, 'https://claude.ai/other']
    });
    const jordan = await user();
    const requestId = await startAuthorizing(claude);
    const { redirectTo } = await approveConsentRequest(requestId, jordan.id);
    const code = new URL(redirectTo).searchParams.get('code')!;
    await expect(
      exchangeAuthorizationCode(
        claude,
        code,
        undefined,
        'https://claude.ai/other'
      )
    ).rejects.toMatchObject({ errorCode: 'invalid_grant' });
  });

  test('notes when it was last used, but not on every call', async () => {
    const claude = await client();
    const jordan = await user();
    const tokens = await connect(claude, jordan.id);
    const lastUsed = async () =>
      (await listConnections(jordan.id))[0].dateLastUsed!.getTime();
    const connectedAt = await lastUsed();

    await verifyAccessToken(
      tokens.access_token,
      new Date(connectedAt + MINUTE)
    );
    expect(await lastUsed()).toBe(connectedAt);

    const muchLater = new Date(connectedAt + 30 * MINUTE);
    await verifyAccessToken(tokens.access_token, muchLater);
    expect(await lastUsed()).toBe(muchLater.getTime());
  });

  test('an access token runs out', async () => {
    const claude = await client();
    const jordan = await user();
    const tokens = await connect(claude, jordan.id);
    await expect(
      verifyAccessToken(
        tokens.access_token,
        new Date(Date.now() + ACCESS_TOKEN_TTL_MS + MINUTE)
      )
    ).rejects.toMatchObject({ errorCode: 'invalid_token' });
  });
});

describe('refreshing', () => {
  test('swaps the refresh token for a new one, again and again', async () => {
    const claude = await client();
    const jordan = await user();
    const tokens = await connect(claude, jordan.id);

    const next = await exchangeRefreshToken(claude, tokens.refresh_token!);
    expect(next.refresh_token).not.toBe(tokens.refresh_token);
    await verifyAccessToken(next.access_token);
    const after = await exchangeRefreshToken(claude, next.refresh_token!);
    await verifyAccessToken(after.access_token);
  });

  test('an old one used again has been copied: the connection is revoked', async () => {
    const claude = await client();
    const jordan = await user();
    const tokens = await connect(claude, jordan.id);
    const next = await exchangeRefreshToken(claude, tokens.refresh_token!);

    await expect(
      exchangeRefreshToken(claude, tokens.refresh_token!)
    ).rejects.toMatchObject({ errorCode: 'invalid_grant' });

    expect(await listConnections(jordan.id)).toEqual([]);
    await expect(
      exchangeRefreshToken(claude, next.refresh_token!)
    ).rejects.toMatchObject({ errorCode: 'invalid_grant' });
    await expect(verifyAccessToken(next.access_token)).rejects.toMatchObject({
      errorCode: 'invalid_token'
    });
  });

  test("an old one from another client doesn't revoke this one's", async () => {
    const claude = await client();
    const other = await client();
    const jordan = await user();
    const tokens = await connect(claude, jordan.id);
    await exchangeRefreshToken(claude, tokens.refresh_token!);

    await expect(
      exchangeRefreshToken(other, tokens.refresh_token!)
    ).rejects.toMatchObject({ errorCode: 'invalid_grant' });
    expect(await listConnections(jordan.id)).toHaveLength(1);
  });

  test('only for the client it was given to', async () => {
    const claude = await client();
    const other = await client();
    const jordan = await user();
    const tokens = await connect(claude, jordan.id);
    await expect(
      exchangeRefreshToken(other, tokens.refresh_token!)
    ).rejects.toMatchObject({ errorCode: 'invalid_grant' });
  });

  test('lapses when left unused', async () => {
    const claude = await client();
    const jordan = await user();
    const tokens = await connect(claude, jordan.id);
    await expect(
      exchangeRefreshToken(
        claude,
        tokens.refresh_token!,
        undefined,
        undefined,
        new Date(Date.now() + REFRESH_TOKEN_TTL_MS + MINUTE)
      )
    ).rejects.toMatchObject({ errorCode: 'invalid_grant' });
  });
});

describe('connected apps', () => {
  test("lapsed ones aren't listed, swept or not", async () => {
    const claude = await client();
    const jordan = await user();
    await connect(claude, jordan.id);
    expect(
      await listConnections(
        jordan.id,
        new Date(Date.now() + REFRESH_TOKEN_TTL_MS + MINUTE)
      )
    ).toEqual([]);
  });

  test('are listed for their user, and removing one cuts it off', async () => {
    const claude = await client();
    const jordan = await user();
    const sam = await user('sam@example.com');
    const tokens = await connect(claude, jordan.id);

    const [connection] = await listConnections(jordan.id);
    expect(connection).toMatchObject({ clientName: 'Claude' });
    expect(await listConnections(sam.id)).toEqual([]);

    await expect(removeConnection(sam.id, connection.id)).rejects.toMatchObject(
      { name: 'NotFound' }
    );
    await removeConnection(jordan.id, connection.id);

    await expect(verifyAccessToken(tokens.access_token)).rejects.toMatchObject({
      errorCode: 'invalid_token'
    });
    await expect(
      exchangeRefreshToken(claude, tokens.refresh_token!)
    ).rejects.toMatchObject({ errorCode: 'invalid_grant' });
  });
});

describe('revoking', () => {
  test('an access token: just that token', async () => {
    const claude = await client();
    const jordan = await user();
    const tokens = await connect(claude, jordan.id);
    await oauthProvider.revokeToken!(claude, { token: tokens.access_token });
    await expect(verifyAccessToken(tokens.access_token)).rejects.toMatchObject({
      errorCode: 'invalid_token'
    });
    expect(await listConnections(jordan.id)).toHaveLength(1);
  });

  test('a refresh token: the whole connection', async () => {
    const claude = await client();
    const jordan = await user();
    const tokens = await connect(claude, jordan.id);
    await oauthProvider.revokeToken!(claude, { token: tokens.refresh_token! });
    expect(await listConnections(jordan.id)).toEqual([]);
  });

  test("not another client's", async () => {
    const claude = await client();
    const other = await client();
    const jordan = await user();
    const tokens = await connect(claude, jordan.id);
    await oauthProvider.revokeToken!(other, { token: tokens.refresh_token! });
    await oauthProvider.revokeToken!(other, { token: tokens.access_token });
    await verifyAccessToken(tokens.access_token);
    expect(await listConnections(jordan.id)).toHaveLength(1);
  });
});

describe('sweeping', () => {
  test('clears lapsed requests and tokens, and apps never let in within a day', async () => {
    const unused = await client();
    const claude = await client();
    const jordan = await user();
    await connect(claude, jordan.id);
    await startAuthorizing(unused);

    const later = new Date(Date.now() + DAY + MINUTE);
    expect(await sweepOAuth(later)).toEqual({
      // Both requests: the one never answered, and the used code's.
      authorizations: 2,
      accessTokens: 1,
      grants: 0,
      clients: 1
    });
    expect(await store.getClient(unused.client_id)).toBeUndefined();
    expect(await store.getClient(claude.client_id)).toBeTruthy();
  });

  test('keeps an app that was let in once, disconnected or lapsed, so it can connect again', async () => {
    const claude = await client();
    const jordan = await user();
    await connect(claude, jordan.id);
    const [connection] = await listConnections(jordan.id);
    await removeConnection(jordan.id, connection.id);

    await sweepOAuth(new Date(Date.now() + REFRESH_TOKEN_TTL_MS + DAY));
    expect(await store.getClient(claude.client_id)).toBeTruthy();
    await connect(claude, jordan.id);
  });

  test('clears connections left unused too long', async () => {
    const claude = await client();
    const jordan = await user();
    await connect(claude, jordan.id);
    const swept = await sweepOAuth(
      new Date(Date.now() + REFRESH_TOKEN_TTL_MS + MINUTE)
    );
    expect(swept.grants).toBe(1);
  });
});

// Through the SDK's handlers as the API mounts them: register, authorize,
// consent, exchange with PKCE, call MCP, refresh, revoke.
describe('over HTTP', () => {
  let server: Server;
  let base: string;

  beforeAll(async () => {
    // The API's own wiring, not a copy of it.
    const { mcpOAuthRouter, requireMcpToken } =
      await import('@/middleware/mcpAuth');
    const app = express();
    app.use(express.json());
    app.use(mcpOAuthRouter);
    app.post('/mcp', requireMcpToken, (req, res) => {
      res.json({ user: (req.auth!.extra!.user as { id: string }).id });
    });
    server = app.listen(0);
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterAll(() => {
    server.close();
  });

  const form = (body: Record<string, string>) => ({
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(body).toString()
  });

  test('a client gets all the way to calling MCP', async () => {
    const jordan = await user();

    const metadata = await (
      await fetch(`${base}/.well-known/oauth-authorization-server`)
    ).json();
    expect(metadata).toMatchObject({
      registration_endpoint: 'http://localhost:8080/register',
      code_challenge_methods_supported: ['S256'],
      authorization_response_iss_parameter_supported: true
    });

    const registered = await (
      await fetch(`${base}/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          client_name: 'Claude',
          redirect_uris: [REDIRECT]
        })
      })
    ).json();
    expect(registered.client_secret).toBeTruthy();

    const verifier = randomBytes(32).toString('base64url');
    const authorize = new URL(`${base}/authorize`);
    authorize.search = new URLSearchParams({
      client_id: registered.client_id,
      redirect_uri: REDIRECT,
      response_type: 'code',
      code_challenge: challengeFor(verifier),
      code_challenge_method: 'S256',
      state: 'abc',
      resource: MCP_URL.href
    }).toString();
    const sent = await fetch(authorize, { redirect: 'manual' });
    expect(sent.status).toBe(302);
    const requestId = new URL(sent.headers.get('location')!).searchParams.get(
      'request'
    )!;

    const { redirectTo } = await approveConsentRequest(requestId, jordan.id);
    const code = new URL(redirectTo).searchParams.get('code')!;

    const exchange = {
      grant_type: 'authorization_code',
      code,
      redirect_uri: REDIRECT,
      client_id: registered.client_id,
      client_secret: registered.client_secret
    };
    const wrongVerifier = await fetch(
      `${base}/token`,
      form({ ...exchange, code_verifier: 'not-the-verifier' })
    );
    expect(wrongVerifier.status).toBe(400);

    const tokenRes = await fetch(
      `${base}/token`,
      form({ ...exchange, code_verifier: verifier })
    );
    expect(tokenRes.status).toBe(200);
    const tokens = await tokenRes.json();

    // Without a token, pointed at where to find out how to get one.
    const unauthorized = await fetch(`${base}/mcp`, { method: 'POST' });
    expect(unauthorized.status).toBe(401);
    expect(unauthorized.headers.get('www-authenticate')).toContain(
      'resource_metadata="http://localhost:8080/.well-known/oauth-protected-resource/mcp"'
    );

    const called = await fetch(`${base}/mcp`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokens.access_token}` }
    });
    expect(await called.json()).toEqual({ user: jordan.id });

    // Refreshed, then revoked: cut off.
    const refreshed = await (
      await fetch(
        `${base}/token`,
        form({
          grant_type: 'refresh_token',
          refresh_token: tokens.refresh_token,
          client_id: registered.client_id,
          client_secret: registered.client_secret
        })
      )
    ).json();
    expect(refreshed.access_token).toBeTruthy();

    const revoked = await fetch(
      `${base}/revoke`,
      form({
        token: refreshed.refresh_token,
        client_id: registered.client_id,
        client_secret: registered.client_secret
      })
    );
    expect(revoked.status).toBe(200);
    const afterRevoking = await fetch(`${base}/mcp`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${refreshed.access_token}` }
    });
    expect(afterRevoking.status).toBe(401);
  });

  test('says where the MCP endpoint gets its tokens', async () => {
    const metadata = await (
      await fetch(`${base}/.well-known/oauth-protected-resource/mcp`)
    ).json();
    expect(metadata).toMatchObject({
      resource: MCP_URL.href,
      authorization_servers: ['http://localhost:8080/'],
      scopes_supported: [MCP_SCOPE]
    });
  });

  test('the hash kept of a secret is no use as the secret', async () => {
    const registered = await (
      await fetch(`${base}/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ redirect_uris: [REDIRECT] })
      })
    ).json();
    const kept = await store.getClient(registered.client_id);
    expect(kept!.client_secret).toBe(
      hashClientSecret(registered.client_secret)
    );
    const res = await fetch(
      `${base}/token`,
      form({
        grant_type: 'refresh_token',
        refresh_token: 'anything',
        client_id: registered.client_id,
        client_secret: kept!.client_secret!
      })
    );
    expect((await res.json()).error).toBe('invalid_client');
  });

  test("a client's secret is checked at the token endpoint", async () => {
    const registered = await (
      await fetch(`${base}/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ redirect_uris: [REDIRECT] })
      })
    ).json();
    const res = await fetch(
      `${base}/token`,
      form({
        grant_type: 'refresh_token',
        refresh_token: 'anything',
        client_id: registered.client_id,
        client_secret: 'wrong'
      })
    );
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe('invalid_client');
  });
});
