import { beforeAll, describe, expect, test, vi } from 'vitest';
import type { NextFunction, Request, Response } from 'express';
import * as schema from 'db';

vi.mock('@/services/database', async () =>
  (await import('@/test/database')).mockDatabase()
);

const { default: db } = await import('@/services/database');
const { getEntitlementsController } = await import('./entitlements');
const { entitlementsFor } = await import('@/test/entitlementsFor');

let team: typeof schema.teams.$inferSelect;

beforeAll(async () => {
  const [{ id: owner }] = await db
    .insert(schema.users)
    .values({ firstName: 'Ada', lastName: 'L', email: 'ada@example.com' })
    .returning({ id: schema.users.id });
  [team] = await db
    .insert(schema.teams)
    .values({ slug: 'acme', name: 'Acme', owner })
    .returning();
  await db
    .insert(schema.projects)
    .values({ slug: 'web', name: 'Web', team: team.id });
});

async function read() {
  const json = vi.fn();
  const next = vi.fn();
  await getEntitlementsController(
    { recountTeam: team } as unknown as Request,
    { json } as unknown as Response,
    next as NextFunction
  );
  expect(next).not.toHaveBeenCalled();
  return json.mock.calls[0][0].data;
}

describe('getEntitlementsController', () => {
  test('gives a team without a row everything, unlimited', async () => {
    const now = new Date();
    expect(await read()).toEqual({
      features: schema.UNLIMITED_ENTITLEMENTS.features,
      monthlySpanQuota: null,
      maxRetentionDays: null,
      maxProjects: null,
      maxMembers: null,
      maxPortals: null,
      reportRetention: [...schema.REPORT_RETENTIONS],
      usage: {
        periodStart: new Date(
          Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)
        ),
        periodEnd: expect.any(Date),
        spansIngested: 0,
        projects: 1,
        members: 1,
        portals: 0
      }
    });
  });

  test("gives a limited team's limits, and this month's spans", async () => {
    const start = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000);
    const end = new Date(start.getTime() + 30 * 24 * 60 * 60 * 1000);
    await schema.setTeamEntitlements(
      db,
      team.id,
      entitlementsFor('most', start, end)
    );
    await db.insert(schema.usageRecords).values({
      team: team.id,
      periodStart: start,
      periodEnd: end,
      spansIngested: 1234
    });
    expect(await read()).toMatchObject({
      features: { portals: true, auditRecords: false },
      monthlySpanQuota: 2_000_000,
      maxPortals: 1,
      reportRetention: ['90d', '6m', '1y', '2y'],
      usage: { periodStart: start, periodEnd: end, spansIngested: 1234 }
    });
  });
});
