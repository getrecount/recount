import { afterEach, describe, expect, test, vi } from 'vitest';

import { setPlugins } from '@/plugins';

const { isAllowedOrigin } = await import('./allowedOrigins');

// Serves a team's portals on another host.
setPlugins([
  {
    name: 'example',
    portalHosts: {
      teamForHostname: async (hostname) =>
        hostname === 'portal.acme.com' ? { teamSlug: 'acme' } : null,
      hostnameForTeam: async () => null
    }
  }
]);

const env = process.env.NODE_ENV;
afterEach(() => {
  process.env.NODE_ENV = env;
});

describe('isAllowedOrigin', () => {
  test.each([
    'https://app.recount.example.org',
    'https://acme.recount.example.org',
    'https://portal.acme.com'
  ])('allows %s', async (origin) => {
    process.env.NODE_ENV = 'production';
    expect(await isAllowedOrigin(origin)).toBe(true);
  });

  test.each([
    'http://app.recount.example.org',
    'https://evil.com',
    'https://portal.acme.com:8443',
    'https://app.recount.example.org.evil.com',
    'not a url'
  ])('refuses %s', async (origin) => {
    process.env.NODE_ENV = 'production';
    expect(await isAllowedOrigin(origin)).toBe(false);
  });

  const local = [
    'http://localhost:5173',
    'http://localhost',
    'http://acme.localhost:5173'
  ];

  test.each(local)('allows %s in development', async (origin) => {
    process.env.NODE_ENV = 'development';
    expect(await isAllowedOrigin(origin)).toBe(true);
  });

  test.each(local)('refuses %s in production', async (origin) => {
    process.env.NODE_ENV = 'production';
    expect(await isAllowedOrigin(origin)).toBe(false);
  });
});

describe('isAllowedOrigin on a server with domains of its own', () => {
  async function load() {
    vi.resetModules();
    vi.stubEnv('PORTAL_ROOT_DOMAIN', 'recount.example.com');
    vi.stubEnv('DASHBOARD_URL', 'http://localhost:8081/');
    const loaded = await import('./allowedOrigins');
    vi.unstubAllEnvs();
    return loaded.isAllowedOrigin;
  }

  test.each([
    'https://app.recount.example.com',
    'https://acme.recount.example.com',
    'http://localhost:8081'
  ])('allows %s', async (origin) => {
    const isAllowed = await load();
    process.env.NODE_ENV = 'production';
    expect(await isAllowed(origin)).toBe(true);
  });

  test.each([
    'https://app.recount.example.org',
    'https://app.recount.example.com.evil.com',
    'http://localhost:5173'
  ])('refuses %s', async (origin) => {
    const isAllowed = await load();
    process.env.NODE_ENV = 'production';
    expect(await isAllowed(origin)).toBe(false);
  });
});

describe('isAllowedOrigin without a portal root domain', () => {
  test('allows only the dashboard and localhost', async () => {
    vi.resetModules();
    vi.stubEnv('PORTAL_ROOT_DOMAIN', '');
    vi.stubEnv('DASHBOARD_URL', 'https://recount.internal');
    const { isAllowedOrigin: isAllowed } = await import('./allowedOrigins');
    vi.unstubAllEnvs();
    process.env.NODE_ENV = 'development';
    expect(await isAllowed('https://recount.internal')).toBe(true);
    expect(await isAllowed('http://acme.localhost:5173')).toBe(true);
    expect(await isAllowed('https://acme.recount.example.org')).toBe(false);
  });
});
