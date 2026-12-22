// Routing under /teams.

import type { AddressInfo } from 'node:net';
import { describe, test, expect, vi, beforeAll, afterAll } from 'vitest';

vi.mock('@/middleware/authUser', () => ({
  default: (_req: unknown, _res: unknown, next: () => void) => next()
}));
vi.mock('@/middleware/loadTeam', () => ({
  default: (
    req: { recountTeam: unknown; recountTeamRole: string },
    _res: unknown,
    next: () => void
  ) => {
    req.recountTeam = { id: 'team-1', slug: 'acme' };
    req.recountTeamRole = 'owner';
    next();
  }
}));
vi.mock('@/controllers/teams', () => {
  const handler = vi.fn((_req: unknown, res: { json: (b: unknown) => void }) =>
    res.json({ name: 'teams' })
  );
  return {
    createController: handler,
    listController: handler,
    updateController: handler,
    deleteController: handler,
    listMembersController: handler,
    updateMemberController: handler,
    removeMemberController: handler,
    revokeInvitationController: handler,
    inviteMemberController: handler
  };
});
vi.mock('@/controllers/projects', () => ({ activityController: vi.fn() }));
vi.mock('@/controllers/entitlements', () => ({
  getEntitlementsController: vi.fn()
}));
vi.mock('@/routes/teamPortals', async () => {
  const { Router } = await import('express');
  return { default: Router() };
});

// Answers with its name and route params.
async function stubRouter(name: string, { root = true } = {}) {
  const { Router } = await import('express');
  const router = Router({ mergeParams: true });
  router.use((req, res, next) => {
    if (!root && req.path === '/') {
      next();
      return;
    }
    res.json({ name, params: req.params });
  });
  return { default: router };
}
vi.mock('@/routes/project', () => stubRouter('project', { root: false }));
vi.mock('@/routes/projects', () => stubRouter('projects'));
const express = (await import('express')).default;
const { default: teamsRouter } = await import('./teams');
const { default: errorResponse } = await import('@/middleware/errorResponse');

let base: string;
let close: () => void;

beforeAll(async () => {
  const app = express();
  app.use(express.json());
  app.use('/teams', teamsRouter);
  app.use(errorResponse);
  const server = app.listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  close = () => server.close();
});

afterAll(() => close());

async function reached(path: string) {
  return (await fetch(`${base}${path}`)).json();
}

describe("a team's and its projects' paths", () => {
  test.each([
    ['/teams/acme/projects/alpha/traces', 'project', 'alpha'],
    ['/teams/acme/projects/alpha', 'projects', undefined],
    ['/teams/acme/projects', 'projects', undefined]
  ])('%s reaches the %s router', async (path, name, projectSlug) => {
    expect(await reached(path)).toEqual({
      name,
      params: { teamSlug: 'acme', ...(projectSlug ? { projectSlug } : {}) }
    });
  });

  test.each([
    [
      '/teams/projects/projects/billing/traces',
      'project',
      'projects',
      'billing'
    ],
    ['/teams/teams/projects/projects/keys', 'project', 'teams', 'projects'],
    ['/teams/billing/projects', 'projects', 'billing', undefined]
  ])('%s reaches the %s router', async (path, name, teamSlug, projectSlug) => {
    expect(await reached(path)).toEqual({
      name,
      params: { teamSlug, ...(projectSlug ? { projectSlug } : {}) }
    });
  });

  test("a team called 'projects' still has its own routes", async () => {
    expect(await reached('/teams/projects/members')).toEqual({
      name: 'teams'
    });
  });
});
