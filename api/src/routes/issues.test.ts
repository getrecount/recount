// Issue and alert rule routes through Express. Auth is stubbed; services are
// mocked.

import type { AddressInfo } from 'node:net';
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  test,
  vi
} from 'vitest';
import type { NextFunction, Request, Response } from 'express';

const ID = 'a1b2c3d4-e5f6-4890-abcd-ef1234567890';
const team = { id: 'team-1', owner: 'user-1' };

const issues = vi.hoisted(() => ({
  listIssues: vi.fn(),
  getIssue: vi.fn(),
  setIssueStatus: vi.fn()
}));
vi.mock('@/services/issues', () => issues);
const rules = vi.hoisted(() => ({
  listAlertRules: vi.fn(),
  createAlertRule: vi.fn(),
  updateAlertRule: vi.fn(),
  deleteAlertRule: vi.fn()
}));
vi.mock('@/services/alertRules', () => rules);
vi.mock('@/services/database', () => ({ default: {} }));
vi.mock('@/middleware/authUser', () => ({
  default: (req: Request, _res: Response, next: NextFunction) => {
    req.recountUser = { id: 'user-1' } as Request['recountUser'];
    req.recountTeam = team as Request['recountTeam'];
    req.recountTeamRole = req.header('x-role') as Request['recountTeamRole'];
    req.recountProject = { id: 'project-1' } as Request['recountProject'];
    next();
  }
}));
vi.mock('@/middleware/loadProject', () => ({
  default: (_req: Request, _res: Response, next: NextFunction) => next()
}));

const express = (await import('express')).default;
const { default: errorResponse } = await import('@/middleware/errorResponse');
const { default: issuesRouter } = await import('./issues');
const { default: alertRulesRouter } = await import('./alertRules');

let base: string;
let close: () => void;

beforeAll(async () => {
  const app = express();
  app.use(express.json());
  app.use('/issues', issuesRouter);
  app.use('/alert-rules', alertRulesRouter);
  app.use(errorResponse);
  const server = app.listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  close = () => server.close();
});
afterAll(() => close());

const rule = {
  level: 'error',
  environments: null,
  workflows: ['Stock sync'],
  frequency: 'new',
  recipients: [ID]
};

beforeEach(() => {
  vi.clearAllMocks();
  issues.listIssues.mockResolvedValue({ data: [], meta: { total: 0 } });
  issues.getIssue.mockResolvedValue({ id: ID });
  issues.setIssueStatus.mockResolvedValue([ID]);
  rules.listAlertRules.mockResolvedValue([]);
  rules.createAlertRule.mockResolvedValue({ id: ID, ...rule });
  rules.updateAlertRule.mockResolvedValue({ id: ID, ...rule });
  rules.deleteAlertRule.mockResolvedValue(true);
});

const call = (method: string, path: string, body?: unknown, role = 'admin') =>
  fetch(`${base}${path}`, {
    method,
    headers: { 'content-type': 'application/json', 'x-role': role },
    body: body === undefined ? undefined : JSON.stringify(body)
  });

describe('issues', () => {
  test('can be seen and resolved by any team member', async () => {
    expect((await call('GET', '/issues', undefined, 'member')).status).toBe(
      200
    );
    expect(issues.listIssues).toHaveBeenCalledWith('project-1', {
      status: 'open',
      page: 1
    });
    const res = await call(
      'PATCH',
      '/issues',
      { ids: [ID], status: 'resolved', note: '  Fixed  ' },
      'member'
    );
    expect(res.status).toBe(200);
    expect(issues.setIssueStatus).toHaveBeenCalledWith('project-1', [ID], {
      status: 'resolved',
      note: 'Fixed',
      userId: 'user-1'
    });
  });

  test.each([
    ['no issues', { ids: [], status: 'resolved' }],
    ['an unknown status', { ids: [ID], status: 'closed' }],
    ['too long a note', { ids: [ID], status: 'open', note: 'x'.repeat(501) }]
  ])('refuses a change with %s', async (_name, body) => {
    expect((await call('PATCH', '/issues', body)).status).toBe(400);
    expect(issues.setIssueStatus).not.toHaveBeenCalled();
  });

  test("404s for one that isn't in the project", async () => {
    issues.getIssue.mockResolvedValue(null);
    issues.setIssueStatus.mockResolvedValue([]);
    expect((await call('GET', `/issues/${ID}`)).status).toBe(404);
    expect(
      (await call('PATCH', '/issues', { ids: [ID], status: 'open' })).status
    ).toBe(404);
  });
});

describe('alert rules', () => {
  test.each(['developer', 'member'])(
    'can be seen but not changed by a %s',
    async (role) => {
      expect((await call('GET', '/alert-rules', undefined, role)).status).toBe(
        200
      );
      for (const [method, path, body] of [
        ['POST', '/alert-rules', rule],
        ['PUT', `/alert-rules/${ID}`, rule],
        ['DELETE', `/alert-rules/${ID}`, undefined]
      ] as const) {
        expect((await call(method, path, body, role)).status).toBe(403);
      }
      expect(rules.createAlertRule).not.toHaveBeenCalled();
      expect(rules.updateAlertRule).not.toHaveBeenCalled();
      expect(rules.deleteAlertRule).not.toHaveBeenCalled();
    }
  );

  test.each(['owner', 'admin'])('can be changed by an %s', async (role) => {
    expect((await call('POST', '/alert-rules', rule, role)).status).toBe(201);
    expect(rules.createAlertRule).toHaveBeenCalledWith('project-1', team, rule);
    expect((await call('PUT', `/alert-rules/${ID}`, rule, role)).status).toBe(
      200
    );
    expect(
      (await call('DELETE', `/alert-rules/${ID}`, undefined, role)).status
    ).toBe(204);
  });

  test.each([
    ['nobody to email', { recipients: [] }],
    [
      'an empty list of workflows, which would match nothing',
      { workflows: [] }
    ],
    ['an unknown level', { level: 'info' }]
  ])('refuses one with %s', async (_name, change) => {
    const res = await call('POST', '/alert-rules', { ...rule, ...change });
    expect(res.status).toBe(400);
    expect(rules.createAlertRule).not.toHaveBeenCalled();
  });

  test("404s for one that isn't in the project", async () => {
    rules.updateAlertRule.mockResolvedValue(null);
    rules.deleteAlertRule.mockResolvedValue(false);
    expect((await call('PUT', `/alert-rules/${ID}`, rule)).status).toBe(404);
    expect((await call('DELETE', `/alert-rules/${ID}`)).status).toBe(404);
  });
});
