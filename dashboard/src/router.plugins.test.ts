import { describe, expect, it, vi } from 'vitest';

// The router is built once, from the plugins built in.
vi.mock('virtual:recount-plugins', () => ({
  default: [
    {
      name: 'extra',
      pages: [
        { path: '-/things', component: () => null },
        { path: '-/things/$thingId', component: () => null }
      ]
    }
  ]
}));

const { appRouter, portalRouter } = await import('./router');

const pageAt = (router: typeof appRouter | typeof portalRouter, path: string) =>
  router.matchRoutes(path, {}).at(-1)?.fullPath;

describe("plugins' pages", () => {
  it('are in the app, beside its own', () => {
    expect(pageAt(appRouter, '/-/things')).toBe('/-/things');
    expect(pageAt(appRouter, '/-/things/t1')).toBe('/-/things/$thingId');
    expect(pageAt(appRouter, '/-/account')).toBe('/-/account');
  });

  it('are not in portals', () => {
    expect(pageAt(portalRouter, '/-/things')).not.toBe('/-/things');
  });
});
