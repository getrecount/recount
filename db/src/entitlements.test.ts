// Entitlements storage and SQL filters, against migrated PGlite.
import assert from 'node:assert/strict';
import { afterAll, beforeAll, beforeEach, describe, it } from 'vitest';
import type { PGlite } from '@electric-sql/pglite';
import { sql } from 'drizzle-orm';

import {
  allowedReportRetention,
  getTeamEntitlements,
  reportRetentionFor,
  setTeamEntitlements,
  teamHasFeature,
  UNLIMITED_ENTITLEMENTS,
  type Entitlements
} from './entitlements';
import { teamEntitlements } from './schema';
import { testDatabase, type TestDb } from './testFixtures';

let client: PGlite;
let db: TestDb;
let team: string;

beforeAll(async () => {
  ({ client, db, team } = await testDatabase());
});

afterAll(async () => {
  await client.close();
});

beforeEach(async () => {
  await db.delete(teamEntitlements);
});

const LIMITED: Entitlements = {
  features: {
    portals: true,
    mcp: false,
    reports: true,
    reportScheduling: false,
    auditRecords: false
  },
  monthlySpanQuota: 3_000_000_000,
  maxIngestBytes: 1024,
  maxRetentionDays: 90,
  maxProjects: 3,
  maxMembers: null,
  maxPortals: 1,
  reportRetention: ['90d', '1y'],
  usagePeriod: {
    start: new Date('2026-12-10T00:00:00Z'),
    end: new Date('2027-01-10T00:00:00Z')
  },
  ingestBlockedReason: null
};

async function hasFeature(feature: 'mcp' | 'portals'): Promise<boolean> {
  const { rows } = await db.execute<{ yes: boolean }>(
    sql`SELECT ${teamHasFeature(sql`${team}::uuid`, feature)} AS yes`
  );
  return rows[0].yes;
}

describe('getTeamEntitlements', () => {
  it('gives a team without a row everything, unlimited', async () => {
    assert.deepEqual(
      await getTeamEntitlements(db, team),
      UNLIMITED_ENTITLEMENTS
    );
  });

  it('reads back what was set, past 32-bit quotas included', async () => {
    await setTeamEntitlements(db, team, LIMITED);
    assert.deepEqual(await getTeamEntitlements(db, team), LIMITED);
  });

  it('replaces the whole set on the next write', async () => {
    await setTeamEntitlements(db, team, LIMITED);
    await setTeamEntitlements(db, team, {
      ...UNLIMITED_ENTITLEMENTS,
      ingestBlockedReason: 'Ingest is paused'
    });
    assert.deepEqual(await getTeamEntitlements(db, team), {
      ...UNLIMITED_ENTITLEMENTS,
      ingestBlockedReason: 'Ingest is paused'
    });
  });

  it('reads report retentions shortest first, however they were written', async () => {
    await setTeamEntitlements(db, team, {
      ...LIMITED,
      reportRetention: ['forever', '90d', '2y']
    });
    assert.deepEqual((await getTeamEntitlements(db, team)).reportRetention, [
      '90d',
      '2y',
      'forever'
    ]);
  });
});

describe('teamHasFeature', () => {
  it('is true for a team without a row', async () => {
    assert.equal(await hasFeature('mcp'), true);
  });

  it("follows the team's row", async () => {
    await setTeamEntitlements(db, team, LIMITED);
    assert.equal(await hasFeature('mcp'), false);
    assert.equal(await hasFeature('portals'), true);
  });
});

describe('report retention', () => {
  it('allows every period without a limit', () => {
    assert.deepEqual(allowedReportRetention(UNLIMITED_ENTITLEMENTS), [
      '90d',
      '6m',
      '1y',
      '2y',
      '3y',
      '7y',
      'forever'
    ]);
  });

  it("keeps a template's retention when it's allowed", () => {
    assert.equal(reportRetentionFor(LIMITED, '1y'), '1y');
  });

  it('cuts a longer one back to the longest allowed', () => {
    assert.equal(reportRetentionFor(LIMITED, '7y'), '1y');
  });

  it('leaves it alone when no period is allowed', () => {
    assert.equal(
      reportRetentionFor({ ...LIMITED, reportRetention: [] }, '7y'),
      '7y'
    );
  });
});
