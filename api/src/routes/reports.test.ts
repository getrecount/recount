// Without the reports feature every report route is refused, except the
// kept-reports count. Controllers and auth are stubbed.

import type { AddressInfo } from 'node:net';
import type { NextFunction, Request, Response } from 'express';
import { describe, test, expect, vi, beforeAll, afterAll } from 'vitest';

const plan = vi.hoisted(() => ({ reports: false }));

vi.mock('@/services/entitlements', async () => {
  const { default: ApiError } = await import('@/ApiError');
  return {
    requireFeature: vi.fn(async (_team: string, feature: string) => {
      if (feature !== 'reports' || !plan.reports) {
        throw new ApiError('Forbidden', 'Not available to this team');
      }
    })
  };
});

const signedIn = (req: Request, _res: Response, next: NextFunction) => {
  req.recountUser = { id: 'user-1' } as Request['recountUser'];
  req.recountTeam = { id: 'team-1' } as Request['recountTeam'];
  req.recountProject = { id: 'proj-1' } as Request['recountProject'];
  next();
};
vi.mock('@/middleware/authUser', () => ({ default: signedIn }));
vi.mock('@/middleware/loadProject', () => ({ default: signedIn }));
vi.mock('@/middleware/loadProjectAccess', () => ({ default: signedIn }));

vi.mock('@/controllers/reports', () => {
  const ok = (_req: Request, res: Response) => res.json({ ok: true });
  return Object.fromEntries(
    [
      'createTemplateController',
      'deleteReportController',
      'deleteTemplateController',
      'downloadReportController',
      'duplicateTemplateController',
      'generateReportController',
      'getReportController',
      'getTemplateController',
      'getTemplateVersionController',
      'listDefaultTemplatesController',
      'listReportsController',
      'listLabelsController',
      'listReportPortalsController',
      'listTemplatesController',
      'listTemplateVersionsController',
      'regenerateReportController',
      'retainedReportsController',
      'setLabelController',
      'updateTemplateController',
      'listPortalReportsController',
      'getPortalReportController',
      'downloadPortalReportController'
    ].map((name) => [name, ok])
  );
});

vi.mock('@/controllers/records', () => {
  const ok = (_req: Request, res: Response) => res.json({ ok: true });
  return {
    downloadReportFileController: ok,
    downloadPortalReportFileController: ok
  };
});

const express = (await import('express')).default;
const { default: reportsRouter } = await import('./reports');
const { default: portalReportsRouter } = await import('./portalReports');

const ID = '9d2e6f1a-3b4c-4d5e-8f6a-7b8c9d0e1f2a';

const TEAM_ROUTES: [string, string][] = [
  ['GET', '/templates'],
  ['GET', '/templates/defaults'],
  ['POST', '/templates'],
  ['GET', `/templates/${ID}`],
  ['GET', `/templates/${ID}/versions`],
  ['GET', `/templates/${ID}/versions/1`],
  ['PATCH', `/templates/${ID}`],
  ['DELETE', `/templates/${ID}`],
  ['POST', `/templates/${ID}/duplicate`],
  ['POST', `/templates/${ID}/generate`],
  ['GET', '/labels'],
  ['GET', '/portals'],
  ['PUT', '/labels'],
  ['GET', '/'],
  ['GET', `/${ID}`],
  ['GET', `/${ID}/download`],
  ['GET', `/${ID}/files/${ID}/download`],
  ['POST', `/${ID}/regenerate`],
  ['DELETE', `/${ID}`]
];

const PORTAL_ROUTES: [string, string][] = [
  ['GET', '/'],
  ['GET', `/${ID}`],
  ['GET', `/${ID}/download`],
  ['GET', `/${ID}/files/${ID}/download`]
];

let base: string;
let close: () => void;

beforeAll(async () => {
  const app = express();
  app.use('/team/project/reports', reportsRouter);
  app.use('/team/project/client/reports', portalReportsRouter);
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

async function statusOf(method: string, path: string) {
  return (await fetch(`${base}${path}`, { method })).status;
}

describe('report routes without the reports feature', () => {
  test.each(TEAM_ROUTES)('refuse %s reports%s', async (method, path) => {
    plan.reports = false;
    expect(await statusOf(method, `/team/project/reports${path}`)).toBe(403);
  });

  test.each(PORTAL_ROUTES)(
    "refuse a portal's %s reports%s",
    async (method, path) => {
      plan.reports = false;
      expect(
        await statusOf(method, `/team/project/client/reports${path}`)
      ).toBe(403);
    }
  );

  test('still count kept reports for the delete dialogs', async () => {
    plan.reports = false;
    expect(await statusOf('GET', '/team/project/reports/retained')).toBe(200);
  });
});

describe('report routes with the reports feature', () => {
  test('are all open', async () => {
    plan.reports = true;
    for (const [method, path] of TEAM_ROUTES) {
      expect(await statusOf(method, `/team/project/reports${path}`)).toBe(200);
    }
    for (const [method, path] of PORTAL_ROUTES) {
      expect(
        await statusOf(method, `/team/project/client/reports${path}`)
      ).toBe(200);
    }
  });
});
