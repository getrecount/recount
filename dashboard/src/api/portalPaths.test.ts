// Portal requests go under /portal/<team>/<portal>, never beside project
// routes, where a portal named "reports" would collide.

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

import { API_BASE } from './client';
import {
  getPortalBranding,
  getPortalOverview,
  getPublicPortalBranding
} from './projects';
import { getPortalReports } from './reports';
import { getTraces, tracesBasePath } from './traces';

const fetchMock = vi.fn(
  async () => new Response(JSON.stringify({ data: {}, meta: {} }))
);

beforeEach(() => {
  fetchMock.mockClear();
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

const requested = () =>
  (fetchMock.mock.calls as unknown as [string][]).map(
    ([url]) => url.replace(API_BASE, '').split('?')[0]
  );

describe('portal API paths', () => {
  it("put a portal's traces under its own address, the team's beside the project", () => {
    expect(tracesBasePath('acme', 'alpha', 'reports')).toBe(
      '/portal/acme/reports/traces'
    );
    expect(tracesBasePath('acme', 'alpha')).toBe(
      '/teams/acme/projects/alpha/traces'
    );
  });

  it("put a portal project's requests under the project's place in it", async () => {
    expect(tracesBasePath('acme', 'alpha', 'bayside/payments')).toBe(
      '/portal/acme/bayside/projects/payments/traces'
    );
    await getPortalReports('token', 'acme', 'bayside/payments');
    await getPortalOverview('token', 'acme', 'bayside');
    expect(requested()).toEqual([
      '/portal/acme/bayside/projects/payments/reports',
      '/portal/acme/bayside/overview'
    ]);
  });

  it('send every portal request there', async () => {
    await getTraces('token', 'acme', 'alpha', {
      sandbox: false,
      portalSlug: 'reports'
    });
    await getPortalBranding('token', 'acme', 'reports');
    await getPublicPortalBranding('acme', 'reports');
    await getPortalReports('token', 'acme', 'reports');
    expect(requested()).toEqual([
      '/portal/acme/reports/traces',
      '/portal/acme/reports/portal-branding',
      '/portal/acme/reports/public-branding',
      '/portal/acme/reports/reports'
    ]);
  });
});
