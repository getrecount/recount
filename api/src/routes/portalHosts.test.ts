// What the portal app asks on a hostname it doesn't recognise.

import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import express from 'express';

import errorResponse from '@/middleware/errorResponse';
import { setPlugins } from '@/plugins';
import portalHostsRouter from './portalHosts';

let base: string;
let close: () => void;

beforeAll(async () => {
  const app = express();
  app.use('/portal-hosts', portalHostsRouter);
  app.use(errorResponse);
  const server = app.listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  close = () => server.close();
});

afterAll(() => {
  close();
  setPlugins([]);
});

const lookUp = (hostname: string) =>
  fetch(`${base}/portal-hosts/${encodeURIComponent(hostname)}`);

describe('a portal host', () => {
  test('is unknown without a plugin serving it', async () => {
    setPlugins([]);
    expect((await lookUp('portals.acme.com')).status).toBe(404);
  });

  test("names the team a plugin serves on it, whatever the hostname's case", async () => {
    setPlugins([
      {
        name: 'domains',
        portalHosts: {
          teamForHostname: async (hostname) =>
            hostname === 'portals.acme.com' ? { teamSlug: 'acme' } : null,
          hostnameForTeam: async () => null
        }
      }
    ]);
    const res = await lookUp('Portals.Acme.com');
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ data: { teamSlug: 'acme' } });
    expect((await lookUp('portals.other.com')).status).toBe(404);
  });
});
