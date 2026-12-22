import { describe, test, expect, vi, beforeEach } from 'vitest';
import type { NextFunction, Request, Response } from 'express';

const mockGetTeamPortalBySlug = vi.hoisted(() =>
  vi.fn(async () => null as unknown)
);
vi.mock('@/services/portals', () => ({
  getTeamPortalRowBySlug: mockGetTeamPortalBySlug
}));

const { getPublicPortalBrandingController } = await import('./publicBranding');

function makeReqRes(params: Record<string, string>) {
  const res = { json: vi.fn() } as unknown as Response;
  const next = vi.fn() as unknown as NextFunction;
  const req = { params } as unknown as Request;
  return { req, res, next };
}

describe('getPublicPortalBrandingController', () => {
  beforeEach(() => {
    mockGetTeamPortalBySlug.mockClear();
    mockGetTeamPortalBySlug.mockResolvedValue(null);
  });

  test('does not require any authentication state on the request', async () => {
    // Deliberately no session.
    const { req, res, next } = makeReqRes({
      teamSlug: 'my-team',
      portalSlug: 'acme-auditors'
    });
    await getPublicPortalBrandingController(req, res, next);
    expect(next).not.toHaveBeenCalled();
  });

  test("resolves the portal by the team's and its own slug", async () => {
    const { req, res, next } = makeReqRes({
      teamSlug: 'my-team',
      portalSlug: 'acme-auditors'
    });
    await getPublicPortalBrandingController(req, res, next);
    expect(mockGetTeamPortalBySlug).toHaveBeenCalledWith(
      'my-team',
      'acme-auditors'
    );
    expect(next).not.toHaveBeenCalled();
  });

  test('returns an all-null branding response when no portal matches', async () => {
    const { req, res, next } = makeReqRes({
      teamSlug: 'my-team',
      portalSlug: 'acme-auditors'
    });
    await getPublicPortalBrandingController(req, res, next);
    expect(res.json).toHaveBeenCalledWith({
      data: {
        title: null,
        description: null,
        logo: null,
        background: null,
        card: null,
        accent: null
      }
    });
    expect(next).not.toHaveBeenCalled();
  });

  test('returns the resolved portal branding, resolving the logo hash into a CDN URL', async () => {
    const originalCdnBaseUrl = process.env.CDN_BASE_URL;
    process.env.CDN_BASE_URL = 'https://cdn.recount.example.org';
    mockGetTeamPortalBySlug.mockResolvedValueOnce({
      portal: {
        name: 'Acme Auditors',
        description: 'Read-only audit access',
        branding: { accent: '#123456', logo: 'a'.repeat(64) }
      },
      team: { id: 'team-1', slug: 'my-team' }
    });
    const { req, res, next } = makeReqRes({
      teamSlug: 'my-team',
      portalSlug: 'acme-auditors'
    });
    await getPublicPortalBrandingController(req, res, next);
    expect(res.json).toHaveBeenCalledWith({
      data: {
        title: 'Acme Auditors',
        description: 'Read-only audit access',
        logo: `https://cdn.recount.example.org/branding/my-team/_portals/${'a'.repeat(64)}.png`,
        background: null,
        card: null,
        accent: '#123456'
      }
    });
    expect(next).not.toHaveBeenCalled();
    process.env.CDN_BASE_URL = originalCdnBaseUrl;
  });

  test('calls next with a validation error when a slug param is missing', async () => {
    const { req, res, next } = makeReqRes({ teamSlug: 'my-team' });
    await getPublicPortalBrandingController(req, res, next);
    expect(next).toHaveBeenCalledWith(expect.any(Error));
    expect(mockGetTeamPortalBySlug).not.toHaveBeenCalled();
  });
});
