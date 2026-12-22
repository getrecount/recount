import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import type { AddressInfo } from 'node:net';
import express, { Router } from 'express';
import { afterEach, describe, expect, test, vi } from 'vitest';

import {
  afterOwnershipTransfer,
  beforeTeamCreated,
  featureUnavailableMessage,
  limitReachedMessage,
  loadPlugins,
  mountRawRoutes,
  mountRoutes,
  pluginSpecifiers,
  portalHostnameForTeam,
  setPlugins,
  startPluginJobs,
  teamForPortalHostname
} from './index';
import type { PluginContext } from './types';

const TEAM = { id: 't', slug: 'acme', name: 'Acme', owner: 'u' };

afterEach(() => setPlugins([]));

describe('pluginSpecifiers', () => {
  test('reads a comma-separated list, paths from the working directory', () => {
    expect(pluginSpecifiers(undefined)).toEqual([]);
    expect(pluginSpecifiers(' ,')).toEqual([]);
    expect(pluginSpecifiers('../plugins/x/api/index.ts, some-package')).toEqual(
      [
        pathToFileURL(path.resolve(process.cwd(), '../plugins/x/api/index.ts'))
          .href,
        'some-package'
      ]
    );
  });
});

describe('loadPlugins', () => {
  test('calls each module’s default export with the context', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'plugin-'));
    const file = path.join(dir, 'plugin.mjs');
    fs.writeFileSync(
      file,
      'export default (ctx) => ({ name: "fake", messages: { featureUnavailable: () => ctx.dashboardUrl } });'
    );
    const context = { dashboardUrl: 'https://app' } as PluginContext;
    const loaded = await loadPlugins(pluginSpecifiers(file), context);
    expect(loaded.map((p) => p.name)).toEqual(['fake']);
    expect(featureUnavailableMessage('mcp')).toBe('https://app');
  });

  test('refuses a module without a factory', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'plugin-'));
    const file = path.join(dir, 'plugin.mjs');
    fs.writeFileSync(file, 'export const nothing = 1;');
    await expect(
      loadPlugins(pluginSpecifiers(file), {} as PluginContext)
    ).rejects.toThrow('no default export');
  });
});

describe('without plugins', () => {
  test('lets everything through, in the core’s own words', async () => {
    await expect(beforeTeamCreated('u')).resolves.toBeUndefined();
    // Portals are only on <team>.PORTAL_ROOT_DOMAIN.
    expect(await teamForPortalHostname('portals.acme.com')).toBeNull();
    expect(await portalHostnameForTeam('acme')).toBeNull();
    expect(featureUnavailableMessage('mcp')).toBe(
      "Your team doesn't have the MCP connector."
    );
    expect(limitReachedMessage('members', 1)).toBe(
      'Your team can have up to 1 member.'
    );
    expect(limitReachedMessage('portals', 0)).toBe(
      "Your team can't have client portals."
    );
  });
});

describe('with plugins', () => {
  test('a refusal stops what was asked', async () => {
    setPlugins([
      {
        name: 'no',
        beforeTeamCreated: async () => {
          throw new Error('refused');
        }
      }
    ]);
    await expect(beforeTeamCreated('u')).rejects.toThrow('refused');
  });

  test('what follows a transfer is best-effort', async () => {
    const after = vi.fn(async () => {});
    setPlugins([
      {
        name: 'fails',
        afterOwnershipTransfer: async () => {
          throw new Error('down');
        }
      },
      { name: 'works', afterOwnershipTransfer: after }
    ]);
    await expect(afterOwnershipTransfer(TEAM, 'v')).resolves.toBeUndefined();
    expect(after).toHaveBeenCalledWith(TEAM, 'v');
  });

  test('the first plugin with words for it has the say', () => {
    setPlugins([
      { name: 'quiet', messages: { limitReached: () => undefined } },
      { name: 'loud', messages: { limitReached: (l, n) => `${l} ${n}` } }
    ]);
    expect(limitReachedMessage('projects', 3)).toBe('projects 3');
  });

  test('portal hosts come from the first plugin that knows them', async () => {
    setPlugins([
      {
        name: 'none',
        portalHosts: {
          teamForHostname: async () => null,
          hostnameForTeam: async () => null
        }
      },
      {
        name: 'domains',
        portalHosts: {
          teamForHostname: async (hostname) =>
            hostname === 'portals.acme.com' ? { teamSlug: 'acme' } : null,
          hostnameForTeam: async (slug) =>
            slug === 'acme' ? 'portals.acme.com' : null
        }
      }
    ]);
    expect(await teamForPortalHostname('portals.acme.com')).toEqual({
      teamSlug: 'acme'
    });
    expect(await teamForPortalHostname('portals.other.com')).toBeNull();
    expect(await portalHostnameForTeam('acme')).toBe('portals.acme.com');
    expect(await portalHostnameForTeam('other')).toBeNull();
  });

  test('jobs run at once and on their interval, until stopped', async () => {
    vi.useFakeTimers();
    try {
      const run = vi.fn(async () => {});
      setPlugins([
        { name: 'j', jobs: [{ name: 'tick', intervalMs: 1000, run }] }
      ]);
      const stop = startPluginJobs();
      expect(run).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(2500);
      expect(run).toHaveBeenCalledTimes(3);
      stop();
      await vi.advanceTimersByTimeAsync(5000);
      expect(run).toHaveBeenCalledTimes(3);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('mounting routes', () => {
  function answering(name: string, at = '/') {
    const router = Router({ mergeParams: true });
    router.get(at, (_req, res) => {
      res.send(name);
    });
    return router;
  }

  async function get(app: express.Express, url: string) {
    const server = app.listen(0);
    try {
      const { port } = server.address() as AddressInfo;
      const res = await fetch(`http://127.0.0.1:${port}${url}`);
      return `${res.status} ${await res.text()}`;
    } finally {
      server.close();
    }
  }

  test("mounts each plugin's routes where it says, in plugin order", async () => {
    setPlugins([
      {
        name: 'a',
        rawRoutes: [{ path: '/hooks/a', router: answering('a raw') }],
        routes: [{ path: '/teams/:teamSlug/a', router: answering('a') }]
      },
      {
        name: 'b',
        routes: [{ path: '/teams/:teamSlug/a', router: answering('b') }]
      }
    ]);
    const app = express();
    mountRawRoutes(app);
    mountRoutes(app);
    expect(await get(app, '/hooks/a')).toBe('200 a raw');
    // The first plugin wins a shared path.
    expect(await get(app, '/teams/acme/a')).toBe('200 a');
  });

  test('passes anything else on, to the core routers after them', async () => {
    const guard = vi.fn((_req, _res, next: () => void) => next());
    setPlugins([
      {
        name: 'a',
        routes: [{ path: '/teams/:teamSlug/a', router: answering('a') }]
      }
    ]);
    const app = express();
    mountRoutes(app);
    // The core's /teams checks never run for a plugin's route.
    const teams = Router();
    teams.use(guard);
    teams.get('/:teamSlug/members', (_req, res) => {
      res.send('core');
    });
    app.use('/teams', teams);

    expect(await get(app, '/teams/acme/a')).toBe('200 a');
    expect(guard).not.toHaveBeenCalled();
    expect(await get(app, '/teams/acme/members')).toBe('200 core');
    expect(guard).toHaveBeenCalledTimes(1);
  });
});
