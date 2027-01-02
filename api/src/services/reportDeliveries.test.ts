// Against PGlite: claiming, leasing and retries. The email provider is stubbed.

import { describe, test, expect, vi, beforeAll, beforeEach } from 'vitest';
import { eq } from 'drizzle-orm';
import * as schema from 'db';
import type { DeliveryPayload } from 'reports';

vi.mock('./database', async () =>
  (await import('@/test/database')).mockDatabase()
);
vi.mock('./email', () => ({ sendReportDelivery: vi.fn() }));

const { default: db } = await import('./database');
const { LEASE_MS, MAX_ATTEMPTS } = await import('./emailOutbox');
const { createReportDeliveries } = await import('./reportDeliveries');

const send = vi.fn(async () => undefined);
const { claim, sendDue } = createReportDeliveries({ db, send });

const NOW = new Date('2026-10-01T02:00:00Z');
const at = (ms: number) => () => new Date(NOW.getTime() + ms);

let user: string;
let report: string;

const payload: DeliveryPayload = {
  reportId: 'r',
  teamSlug: 'team',
  projectSlug: 'project',
  portalSlug: null,
  teamName: 'Northwind',
  subject: 'Acme',
  title: 'Monthly health report',
  period: 'September 2026',
  attentionCount: 0,
  attention: []
};

beforeAll(async () => {
  [{ id: user }] = await db
    .insert(schema.users)
    .values({
      firstName: 'Ada',
      lastName: 'Lovelace',
      email: 'ada@example.com'
    })
    .returning({ id: schema.users.id });
  const [team] = await db
    .insert(schema.teams)
    .values({ slug: 'team', name: 'Team', owner: user })
    .returning({ id: schema.teams.id });
  const [project] = await db
    .insert(schema.projects)
    .values({ slug: 'project', name: 'Project', team: team.id })
    .returning({ id: schema.projects.id });
  const [template] = await db
    .insert(schema.reportTemplates)
    .values({ project: project.id, name: 'Monthly health' })
    .returning({ id: schema.reportTemplates.id });
  await db
    .insert(schema.reportTemplateVersions)
    .values({ template: template.id, version: 1, definition: {} });
  [{ id: report }] = await db
    .insert(schema.reports)
    .values({
      project: project.id,
      template: template.id,
      templateVersion: 1,
      status: 'complete',
      scheduled: true,
      periodStart: new Date('2026-09-01T00:00:00Z'),
      periodEnd: new Date('2026-10-01T00:00:00Z'),
      timezone: 'UTC',
      resolvedFilter: {},
      final: true
    })
    .returning({ id: schema.reports.id });
});

beforeEach(async () => {
  send.mockReset();
  send.mockResolvedValue(undefined);
  await db.delete(schema.reportDeliveries);
});

async function queue(email: string): Promise<string> {
  const [row] = await db
    .insert(schema.reportDeliveries)
    .values({
      report,
      audience: 'team',
      user,
      email,
      payload,
      dateCreated: NOW
    })
    .returning({ id: schema.reportDeliveries.id });
  return row.id;
}

async function row(id: string) {
  const [r] = await db
    .select()
    .from(schema.reportDeliveries)
    .where(eq(schema.reportDeliveries.id, id));
  return r;
}

describe('sending report emails', () => {
  test('sends each due email once', async () => {
    const ready = await queue('ada@example.com');
    const other = await queue('admin@example.com');

    expect(await sendDue(at(0))).toEqual({ sent: 2, failed: 0, retrying: 0 });
    expect(send).toHaveBeenCalledTimes(2);
    expect(send).toHaveBeenCalledWith(
      expect.objectContaining({ id: ready, email: 'ada@example.com', payload })
    );
    expect(await row(ready)).toMatchObject({ status: 'sent', attempts: 1 });
    expect((await row(other)).status).toBe('sent');

    expect(await sendDue(at(60_000))).toEqual({
      sent: 0,
      failed: 0,
      retrying: 0
    });
    expect(send).toHaveBeenCalledTimes(2);
  });

  test('retries a refused email later, and gives up after the last attempt', async () => {
    const id = await queue('ada@example.com');
    send.mockRejectedValue(new Error('rate_limit_exceeded: Too many requests'));

    expect(await sendDue(at(0))).toEqual({ sent: 0, failed: 0, retrying: 1 });
    expect(await row(id)).toMatchObject({
      status: 'pending',
      attempts: 1,
      errorMessage: 'rate_limit_exceeded: Too many requests'
    });
    // Not due again for a minute.
    expect(await sendDue(at(30_000))).toEqual({
      sent: 0,
      failed: 0,
      retrying: 0
    });

    // Each retry waits longer; run far enough ahead to reach each.
    let elapsed = 0;
    for (let attempt = 2; attempt <= MAX_ATTEMPTS; attempt++) {
      elapsed += 2 * 60 * 60_000;
      await sendDue(at(elapsed));
    }
    expect(send).toHaveBeenCalledTimes(MAX_ATTEMPTS);
    expect(await row(id)).toMatchObject({
      status: 'failed',
      attempts: MAX_ATTEMPTS
    });
  });

  test("leases a claimed email, and retries it once a dead task's lease runs out", async () => {
    const id = await queue('ada@example.com');
    // A task claims it, then dies before sending.
    expect((await claim(NOW)).map((d) => d.id)).toEqual([id]);
    expect(await claim(new Date(NOW.getTime() + 60_000))).toEqual([]);

    expect(await sendDue(at(LEASE_MS))).toEqual({
      sent: 1,
      failed: 0,
      retrying: 0
    });
    expect(await row(id)).toMatchObject({ status: 'sent', attempts: 2 });
  });

  test('gives up on an email whose every attempt died mid-send', async () => {
    const id = await queue('ada@example.com');
    await db
      .update(schema.reportDeliveries)
      .set({ attempts: MAX_ATTEMPTS })
      .where(eq(schema.reportDeliveries.id, id));
    expect(await sendDue(at(0))).toEqual({ sent: 0, failed: 0, retrying: 0 });
    expect(send).not.toHaveBeenCalled();
    expect(await row(id)).toMatchObject({
      status: 'failed',
      errorMessage: 'Sending failed after repeated attempts'
    });
  });
});
