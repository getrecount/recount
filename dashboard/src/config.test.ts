import { describe, test, expect, afterEach, vi } from 'vitest';

import {
  getPortalHost,
  getPortalTeamSlug,
  onForeignHost,
  portalPath,
  portalUrl,
  resolvePortalHost,
  savePortalSignInContext,
  readPortalSignInContext
} from './config';
import { configFor } from './test/configFor';

const originalLocation = window.location;

afterEach(() => {
  Object.defineProperty(window, 'location', {
    value: originalLocation,
    writable: true
  });
});

function setLocation(overrides: {
  hostname: string;
  protocol?: string;
  port?: string;
  search?: string;
  hash?: string;
}) {
  const location = {
    ...window.location,
    port: '',
    protocol: 'https:',
    search: '',
    hash: '',
    ...overrides
  };
  Object.defineProperty(window, 'location', {
    value: {
      ...location,
      origin: `${location.protocol}//${location.hostname}${location.port ? `:${location.port}` : ''}`
    },
    writable: true
  });
}

describe('getPortalTeamSlug', () => {
  test('returns the team slug for a recount.example.org portal subdomain', () => {
    setLocation({ hostname: 'acme.recount.example.org' });
    expect(getPortalTeamSlug()).toBe('acme');
  });

  test('returns the team slug for the local dev .localhost equivalent', () => {
    setLocation({ hostname: 'acme.localhost' });
    expect(getPortalTeamSlug()).toBe('acme');
  });

  test('returns undefined for bare localhost', () => {
    setLocation({ hostname: 'localhost' });
    expect(getPortalTeamSlug()).toBeUndefined();
  });

  test('returns undefined for the app subdomain on either domain', () => {
    setLocation({ hostname: 'app.recount.example.org' });
    expect(getPortalTeamSlug()).toBeUndefined();
    setLocation({ hostname: 'app.localhost' });
    expect(getPortalTeamSlug()).toBeUndefined();
  });

  test('returns undefined for the root domain itself', () => {
    setLocation({ hostname: 'recount.example.org' });
    expect(getPortalTeamSlug()).toBeUndefined();
  });

  test('returns undefined for a nested subdomain', () => {
    setLocation({ hostname: 'foo.acme.recount.example.org' });
    expect(getPortalTeamSlug()).toBeUndefined();
  });
});

describe('portalUrl', () => {
  test('builds the prod portal URL when not running on localhost', () => {
    setLocation({ hostname: 'app.recount.example.org' });
    expect(portalUrl('acme')).toBe('https://acme.recount.example.org');
  });

  test('builds a <team>.localhost URL, preserving protocol and port, in local dev', () => {
    setLocation({ hostname: 'localhost', protocol: 'http:', port: '5173' });
    expect(portalUrl('acme')).toBe('http://acme.localhost:5173');
  });

  test('builds a <team>.localhost URL when already on a team subdomain locally', () => {
    setLocation({
      hostname: 'other-team.localhost',
      protocol: 'http:',
      port: '5173'
    });
    expect(portalUrl('acme')).toBe('http://acme.localhost:5173');
  });

  test('omits the port when running on localhost without one', () => {
    setLocation({ hostname: 'localhost', protocol: 'http:', port: '' });
    expect(portalUrl('acme')).toBe('http://acme.localhost');
  });
});

describe('a self-hosted portal root domain (VITE_PORTAL_ROOT_DOMAIN)', () => {
  test("builds teams' portal URLs on it", async () => {
    const config = await configFor('recount.example.com');
    setLocation({ hostname: 'app.recount.example.com' });
    expect(config.portalUrl('acme')).toBe('https://acme.recount.example.com');
  });

  test("without one, finds portals only on localhost, and takes anywhere else for a plugin's host", async () => {
    const config = await configFor('');
    setLocation({ hostname: 'acme.localhost' });
    expect(config.getPortalTeamSlug()).toBe('acme');
    expect(config.onForeignHost()).toBe(false);
    setLocation({ hostname: 'acme.recount.example.org' });
    expect(config.getPortalTeamSlug()).toBeUndefined();
    expect(config.onForeignHost()).toBe(true);
  });

  // Portal host detection is tested in src/index.test.ts.
  test("reads the team's slug from its subdomain", async () => {
    const config = await configFor('recount.example.com');
    setLocation({ hostname: 'acme.recount.example.com' });
    expect(config.getPortalTeamSlug()).toBe('acme');
  });
});

describe('savePortalSignInContext / readPortalSignInContext', () => {
  afterEach(() => {
    sessionStorage.clear();
  });

  test('returns null when nothing has been saved', () => {
    expect(readPortalSignInContext()).toBeNull();
  });

  test('round-trips a saved context', () => {
    savePortalSignInContext({ portalSlug: 'acme-auditors' });
    expect(readPortalSignInContext()).toEqual({ portalSlug: 'acme-auditors' });
  });

  test('returns null for malformed JSON rather than throwing', () => {
    sessionStorage.setItem('recount_portal_sign_in_context', 'not json');
    expect(readPortalSignInContext()).toBeNull();
  });

  test('returns null for a saved value missing required fields', () => {
    sessionStorage.setItem(
      'recount_portal_sign_in_context',
      JSON.stringify({ projectSlug: 'my-project' })
    );
    expect(readPortalSignInContext()).toBeNull();
  });
});

describe('portal hosts a plugin serves', () => {
  afterEach(() => vi.unstubAllGlobals());

  test("treat any hostname that isn't ours or local as one", () => {
    for (const hostname of [
      'app.recount.example.org',
      'acme.recount.example.org',
      'recount.example.org',
      'localhost',
      'acme.localhost',
      '127.0.0.1',
      '[::1]'
    ]) {
      setLocation({ hostname });
      expect(onForeignHost()).toBe(false);
    }
    setLocation({ hostname: 'portals.agency.com' });
    expect(onForeignHost()).toBe(true);
  });

  test('ask the API whose the host is, and are then that team', async () => {
    setLocation({ hostname: 'portals.agency.com' });
    const fetchMock = vi.fn(
      async () =>
        new Response(JSON.stringify({ data: { teamSlug: 'northwind' } }))
    );
    vi.stubGlobal('fetch', fetchMock);

    expect(await resolvePortalHost()).toEqual({
      hostname: 'portals.agency.com',
      teamSlug: 'northwind'
    });
    expect(String((fetchMock.mock.calls[0] as unknown[])[0])).toMatch(
      /\/portal-hosts\/portals\.agency\.com$/
    );
    expect(getPortalTeamSlug()).toBe('northwind');
    // Portals are under /<portal>, as on the team's portal domain.
    expect(portalPath('acme', '/traces')).toBe('/acme/traces');
  });

  test("aren't one when the API can't be reached from the host", async () => {
    setLocation({ hostname: 'pending.example.com' });
    // What a CORS refusal looks like to fetch.
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new TypeError('Failed to fetch');
      })
    );
    expect(await resolvePortalHost()).toBeNull();
  });

  test("aren't one when the API doesn't know the host", async () => {
    setLocation({ hostname: 'unknown.example.com' });
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('', { status: 404 }))
    );
    expect(await resolvePortalHost()).toBeNull();
    expect(getPortalHost()).toBeNull();
  });
});
