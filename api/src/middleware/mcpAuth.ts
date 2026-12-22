import express, { Router } from 'express';
import type { NextFunction, Request, Response } from 'express';
import { requireBearerAuth } from '@modelcontextprotocol/sdk/server/auth/middleware/bearerAuth.js';
import { metadataHandler } from '@modelcontextprotocol/sdk/server/auth/handlers/metadata.js';
import {
  createOAuthMetadata,
  getOAuthProtectedResourceMetadataUrl,
  mcpAuthRouter
} from '@modelcontextprotocol/sdk/server/auth/router.js';

import {
  hashClientSecret,
  ISSUER_URL,
  MCP_SCOPE,
  MCP_URL,
  oauthProvider
} from '@/services/oauth';

// OAuth server for MCP clients. The SDK needs it mounted at the API root.

// Secrets are stored hashed but the SDK compares verbatim, so hash what's sent
// first. A missing secret matches nothing: fails closed.
function hashSentClientSecret(
  req: Request,
  _res: Response,
  next: NextFunction
) {
  if (typeof req.body?.client_secret === 'string') {
    req.body.client_secret = hashClientSecret(req.body.client_secret);
  }
  next();
}

// Advertises iss in redirects (RFC 9207) so clients check it.
const metadata = {
  ...createOAuthMetadata({
    provider: oauthProvider,
    issuerUrl: ISSUER_URL,
    scopesSupported: [MCP_SCOPE]
  }),
  authorization_response_iss_parameter_supported: true
};

export const mcpOAuthRouter = Router();
mcpOAuthRouter.use(
  ['/token', '/revoke'],
  express.urlencoded({ extended: false }),
  hashSentClientSecret
);
// Replaces the SDK's own copy.
mcpOAuthRouter.use(
  '/.well-known/oauth-authorization-server',
  metadataHandler(metadata)
);
mcpOAuthRouter.use(
  mcpAuthRouter({
    provider: oauthProvider,
    issuerUrl: ISSUER_URL,
    resourceServerUrl: MCP_URL,
    scopesSupported: [MCP_SCOPE],
    resourceName: 'Recount',
    // Secrets never expire; connections end on removal or disuse.
    clientRegistrationOptions: { clientSecretExpirySeconds: 0 }
  })
);

// The 401 points the client at where to get a token.
export const requireMcpToken = requireBearerAuth({
  verifier: oauthProvider,
  requiredScopes: [MCP_SCOPE],
  resourceMetadataUrl: getOAuthProtectedResourceMetadataUrl(MCP_URL),
  expectedResource: MCP_URL
});
