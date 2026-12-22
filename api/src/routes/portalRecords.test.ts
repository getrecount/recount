// A previewing team member can do all a member can. Auth, the feature
// check and the controllers are stubbed.

import type { AddressInfo } from 'node:net';
import type { NextFunction, Request, Response } from 'express';
import { describe, test, expect, vi, beforeAll, afterAll } from 'vitest';

const previewing = (req: Request, _res: Response, next: NextFunction) => {
  req.recountUser = { id: 'user-1' } as Request['recountUser'];
  req.recountProject = { id: 'proj-1' } as Request['recountProject'];
  req.recountPortalPreview = true;
  next();
};
vi.mock('@/middleware/loadProjectAccess', () => ({ default: previewing }));
vi.mock('@/middleware/checkFeature', () => ({
  default: () => (_req: Request, _res: Response, next: NextFunction) => next()
}));

vi.mock('@/controllers/records', () => {
  const ok = (_req: Request, res: Response) => res.json({ ok: true });
  return Object.fromEntries(
    [
      'createPortalViewController',
      'deletePortalViewController',
      'listPortalViewsController',
      'portalExportController',
      'portalRecordsAccessController',
      'portalQueryRecordsController',
      'portalRecordController',
      'portalRecordSetsController',
      'updatePortalViewController'
    ].map((name) => [name, ok])
  );
});

const express = (await import('express')).default;
const { default: portalRecordsRouter } = await import('./portalRecords');

const ID = '9d2e6f1a-3b4c-4d5e-8f6a-7b8c9d0e1f2a';

let base: string;
let close: () => void;

beforeAll(async () => {
  const app = express();
  app.use('/records', portalRecordsRouter);
  app.use(
    (
      err: Error & { status?: number },
      _req: Request,
      res: Response,
      _next: NextFunction
    ) => {
      res.status(err.status ?? 500).json({ error: err.message });
    }
  );
  const server = app.listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  close = () => server.close();
});

afterAll(() => close());

describe("a team member's preview of a portal's records", () => {
  test.each([
    ['POST', '/views'],
    ['PATCH', `/views/${ID}`],
    ['DELETE', `/views/${ID}`],
    ['POST', '/exports']
  ])('can %s %s, as a member can', async (method, path) => {
    const res = await fetch(`${base}/records${path}`, { method });
    expect(res.status).toBe(200);
  });
});
