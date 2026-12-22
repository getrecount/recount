// Quota check and controller stubbed.

import type { AddressInfo } from 'node:net';
import { describe, test, expect, vi, beforeAll, afterAll } from 'vitest';

vi.mock('@/middleware/checkQuota', () => ({
  default: (_req: unknown, _res: unknown, next: () => void) => next()
}));
vi.mock('@/controllers/ingest', () => ({
  default: (
    req: { originalUrl: string },
    res: { json: (b: unknown) => void }
  ) => res.json({ ingested: req.originalUrl })
}));

const express = (await import('express')).default;
const {
  default: ingestRouter,
  INGEST_PATHS,
  isIngestPath
} = await import('./ingest');

let base: string;
let close: () => void;

beforeAll(async () => {
  const app = express();
  app.use(INGEST_PATHS, ingestRouter);
  app.use((_req, res) => {
    res.status(404).json({ ingested: null });
  });
  const server = app.listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  close = () => server.close();
});

afterAll(() => close());

async function post(path: string) {
  const res = await fetch(`${base}${path}`, { method: 'POST' });
  return {
    status: res.status,
    body: (await res.json()) as { ingested: string | null }
  };
}

describe('ingest routes', () => {
  test.each(['/ingest', '/v1/ingest', '/V1/Ingest'])(
    '%s reaches ingest',
    async (path) => {
      expect(await post(path)).toEqual({
        status: 200,
        body: { ingested: path }
      });
    }
  );

  test.each(['/v1', '/v2/ingest', '/v1/ingestion'])(
    "%s doesn't",
    async (path) => {
      expect((await post(path)).status).toBe(404);
    }
  );
});

describe('isIngestPath', () => {
  test.each([
    ['/ingest', true],
    ['/ingest/', true],
    ['/v1/ingest', true],
    ['/v1/ingest/', true],
    // Express routes ignore case, so the limiter's skip must too.
    ['/V1/Ingest', true],
    ['/INGEST', true],
    ['/ingestion', false],
    ['/v1/ingestion', false],
    ['/v1', false],
    ['/teams/acme/projects/web/ingest-failures', false]
  ])('%s -> %s', (path, expected) => {
    expect(isIngestPath(path)).toBe(expected);
  });
});
