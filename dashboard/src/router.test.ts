import { describe, expect, it } from 'vitest';

import { appRouter, portalRouter } from './router';

function pageAt(
  router: typeof appRouter | typeof portalRouter,
  pathname: string
): string | undefined {
  return router.matchRoutes(pathname, {}).at(-1)?.fullPath;
}

describe('the app routes', () => {
  it.each([
    ['/-/sign-in', '/-/sign-in'],
    ['/-/verify', '/-/verify'],
    ['/-/invite/tok', '/-/invite/$token'],
    ['/-/project-invite/tok', '/-/project-invite/$token'],
    ['/-/oauth-consent', '/-/oauth-consent'],
    ['/-/account', '/-/account'],
    ['/-/portals', '/-/portals'],
    ['/acme', '/$teamId/'],
    ['/acme/-/users', '/$teamId/-/users'],
    ['/acme/-/management', '/$teamId/-/management'],
    ['/acme/-/portals', '/$teamId/-/portals'],
    ['/acme/api/traces', '/$teamId/$projectSlug/traces']
  ])('%s is %s', (path, route) => {
    expect(pageAt(appRouter, path)).toBe(route);
  });

  // The point of '-': no name is kept from a team or a project.
  it.each([
    ['/account', '/$teamId/'],
    ['/portals', '/$teamId/'],
    ['/sign-in', '/$teamId/'],
    ['/acme/users/traces', '/$teamId/$projectSlug/traces'],
    ['/acme/management/settings', '/$teamId/$projectSlug/settings'],
    ['/acme/portals/traces', '/$teamId/$projectSlug/traces']
  ])("%s is a team's or a project's: %s", (path, route) => {
    expect(pageAt(appRouter, path)).toBe(route);
  });
});

describe('the portal routes', () => {
  it.each([
    ['/-/sign-in', '/-/sign-in'],
    ['/harbour/-/invite/tok', '/$portalSlug/-/invite/$token'],
    ['/harbour', '/$portalSlug/'],
    ['/harbour/api/traces', '/$portalSlug/$portalProjectSlug/traces'],
    [
      '/harbour/api/reports/r1',
      '/$portalSlug/$portalProjectSlug/reports/$reportId'
    ]
  ])('%s is %s', (path, route) => {
    expect(pageAt(portalRouter, path)).toBe(route);
  });

  // A portal or a project in it can have a page's name.
  it.each([
    ['/sign-in', '/$portalSlug/'],
    ['/harbour/traces', '/$portalSlug/$portalProjectSlug/'],
    ['/harbour/traces/traces', '/$portalSlug/$portalProjectSlug/traces'],
    ['/harbour/reports/records', '/$portalSlug/$portalProjectSlug/records']
  ])("%s is a portal's or its project's: %s", (path, route) => {
    expect(pageAt(portalRouter, path)).toBe(route);
  });
});
