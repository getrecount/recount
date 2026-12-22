// index.html's inline script copies config.ts's portal-host rules; this keeps
// them in step.

import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  RESERVED_SUBDOMAINS,
  getPortalTeamSlug,
  onForeignHost
} from '@/config';
import indexHtml from '../index.html?raw';
import { configFor } from './test/configFor';

function scriptFor(rootDomain: string): string {
  return indexHtml
    .match(/<script>([\s\S]*?)<\/script>/)![1]
    .replace('__PORTAL_ROOT_DOMAIN__', JSON.stringify(rootDomain));
}
const script = scriptFor('recount.example.org');

function bootTreatsAsPortal(hostname: string, source = script): boolean {
  const add = vi.fn();
  const doc = {
    documentElement: { classList: { add } },
    title: 'Recount Dashboard'
  };
  new Function('location', 'document', source)({ hostname }, doc);
  return add.mock.calls.some(([cls]) => cls === 'light');
}

const originalLocation = window.location;
afterEach(() => {
  Object.defineProperty(window, 'location', {
    value: originalLocation,
    writable: true
  });
});

// A foreign host counts as a portal: a plugin may serve it.
function appTreatsAsPortal(hostname: string): boolean {
  Object.defineProperty(window, 'location', {
    value: { ...originalLocation, hostname },
    writable: true
  });
  return getPortalTeamSlug() !== undefined || onForeignHost();
}

const hosts = [
  'acme.recount.example.org',
  'acme.localhost',
  'recount.example.org',
  'app.recount.example.org',
  'app.staging.recount.example.org',
  'foo.acme.recount.example.org',
  'localhost',
  '127.0.0.1',
  '[::1]',
  'portals.agency.com',
  ...[...RESERVED_SUBDOMAINS].flatMap((label) => [
    `${label}.recount.example.org`,
    `${label}.localhost`
  ])
];

describe('index.html portal boot script', () => {
  it.each(hosts)('agrees with the app about %s', (hostname) => {
    expect(bootTreatsAsPortal(hostname)).toBe(appTreatsAsPortal(hostname));
  });

  it.each([
    ['acme.recount.example.com', true],
    ['recount.example.com', false],
    ['app.recount.example.com', false],
    ['foo.acme.recount.example.com', false],
    ['acme.localhost', true],
    // Under another root domain, so just another foreign host here.
    ['acme.recount.example.org', true],
    ['portals.agency.com', true]
  ])(
    'agrees with the app about %s on a self-hosted portal root domain',
    async (hostname, portal) => {
      const config = await configFor('recount.example.com');
      Object.defineProperty(window, 'location', {
        value: { ...originalLocation, hostname },
        writable: true
      });
      const app =
        config.getPortalTeamSlug() !== undefined || config.onForeignHost();
      expect(app).toBe(portal);
      expect(
        bootTreatsAsPortal(hostname, scriptFor('recount.example.com'))
      ).toBe(portal);
    }
  );

  it('blanks the tab on a portal', () => {
    const doc = {
      documentElement: { classList: { add: vi.fn() } },
      title: 'Recount Dashboard'
    };
    new Function('location', 'document', script)(
      { hostname: 'acme.recount.example.org' },
      doc
    );
    expect(doc.title).toBe('');
  });
});
