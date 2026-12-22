import { describe, test, expect, vi } from 'vitest';

describe('portal addresses', () => {
  test("are on the team's portal domain, or its own", async () => {
    vi.stubEnv('DASHBOARD_URL', 'https://app.recount.example.org');
    vi.resetModules();
    const { portalUrl, teamPortalOrigin } = await import('./portalUrls');
    expect(teamPortalOrigin('northwind')).toBe(
      'https://northwind.recount.example.org'
    );
    expect(portalUrl('northwind', 'client')).toBe(
      'https://northwind.recount.example.org/client'
    );
    expect(portalUrl('northwind', 'client', 'portals.northwind.com')).toBe(
      'https://portals.northwind.com/client'
    );
  });

  test('need PORTAL_ROOT_DOMAIN off localhost', async () => {
    vi.stubEnv('DASHBOARD_URL', 'https://app.recount.example.org');
    vi.stubEnv('PORTAL_ROOT_DOMAIN', '');
    vi.resetModules();
    const { portalUrl } = await import('./portalUrls');
    expect(() => portalUrl('northwind', 'client')).toThrow(
      'PORTAL_ROOT_DOMAIN is not set'
    );
  });

  test('use the team subdomain of localhost in development', async () => {
    vi.stubEnv('DASHBOARD_URL', 'http://localhost:5173');
    vi.resetModules();
    const { portalUrl } = await import('./portalUrls');
    expect(portalUrl('northwind', 'client')).toBe(
      'http://northwind.localhost:5173/client'
    );
  });

  test("open an invitation on the portal's own host", async () => {
    const { portalInviteUrl } = await import('./portalUrls');
    expect(
      portalInviteUrl('https://portals.northwind.com/client', 'tok_abc')
    ).toBe('https://portals.northwind.com/client/-/invite/tok_abc');
  });
});
