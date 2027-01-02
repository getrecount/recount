// From a stored trace to an issue to an email, against PGlite.

import { beforeEach, describe, expect, test, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import * as schema from 'db';

import type { AlertPayload } from './alertDigests';

vi.mock('./database', async () =>
  (await import('@/test/database')).mockDatabase()
);
vi.mock('./email', () => ({ sendAlertEmail: vi.fn() }));

const { default: db } = await import('./database');
const { seedProject, seedTeam, seedUser } = await import('@/test/seed');
const { createIngestFunctions } = await import('./ingest');
const { recordIngestFailure } = await import('./ingestFailures');
const {
  addComment,
  DAYS_SHOWN,
  deleteComment,
  getIssue,
  listIssues,
  setIssueStatus
} = await import('./issues');
const {
  createAlertRule,
  listAlertRules,
  updateAlertRule,
  deleteAlertRule,
  MAX_RULES
} = await import('./alertRules');
const { createAlertDigests, GAP_MS, MAX_ITEMS } =
  await import('./alertDigests');
const { deleteTrace } = await import('./traces');

const { persistIngestedTrace } = createIngestFunctions(db);
type Send = Parameters<typeof createAlertDigests>[0]['send'];
const send = vi.fn<Send>(async () => undefined);
const { queueDue, sendDue } = createAlertDigests({ db, send });

const DAY = 24 * 60 * 60_000;
const NOW = new Date();
const ago = (ms: number) => new Date(NOW.getTime() - ms);
const later = (ms: number) => new Date(NOW.getTime() + ms);

let project: string;
let team: { id: string; owner: string };
let owner: { id: string; email: string };

beforeEach(async () => {
  // Issues cascade; pending runs of earlier tests would be picked up too.
  await db.delete(schema.projects);
  send.mockClear();
  owner = await seedUser();
  team = await seedTeam({ owner: owner.id });
  ({ id: project } = await seedProject({ team: team.id }));
});

type Alert = {
  key?: string;
  label?: string;
  level: 'warn' | 'error';
  checks?: { target?: string; value: number }[];
};

async function run(
  alerts: Alert[][],
  {
    at = NOW,
    name = 'Stock sync',
    environment = 'production',
    sandbox = false,
    ids
  }: {
    at?: Date;
    name?: string;
    environment?: string;
    sandbox?: boolean;
    ids?: { traceId: string; spanIds: string[] };
  } = {}
) {
  const trace = ids ?? {
    traceId: crypto.randomUUID(),
    spanIds: alerts.map(() => crypto.randomUUID())
  };
  await persistIngestedTrace(
    {
      name,
      environment,
      retentionPeriod: '1y',
      spans: alerts.map((a, order) => ({
        type: 'json',
        name: `span ${order}`,
        order,
        input: {},
        alerts: a
      }))
    },
    { projectId: project, sandbox },
    trace,
    at
  );
  return trace;
}

const error = (label: string, key?: string): Alert => ({
  label,
  key,
  level: 'error'
});
const open = async () =>
  (await listIssues(project, { status: 'open', page: 1 })).data;
const only = async () => {
  const [issue, ...rest] = await open();
  expect(rest).toEqual([]);
  return issue;
};
const set = (id: string, status: 'open' | 'resolved' | 'muted') =>
  setIssueStatus(project, [id], { status, userId: owner.id });
const detail = (
  id: string,
  { from = project, timezone = 'UTC', userId = owner.id } = {}
) => getIssue(from, id, { timezone, userId });

const rule = (input: Partial<Parameters<typeof createAlertRule>[2]> = {}) =>
  createAlertRule(project, team, {
    level: 'error',
    environments: null,
    workflows: null,
    frequency: 'new',
    recipients: [owner.id],
    ...input
  });
const sent = () =>
  send.mock.calls.map(([e]) => ({
    to: e.email,
    labels: e.payload.items.map((i) => i.label)
  }));
const deliver = async (now = NOW) => {
  await queueDue(now);
  // Queued at `now`, which can be ahead of the clock.
  await sendDue(() => now);
};

describe('issues', () => {
  test('counts the same alert as one issue, and a different one as another', async () => {
    await run([
      [
        error('Stock feed is out of date: A'),
        error('Stock feed is out of date: B')
      ]
    ]);
    await run([[error('Stock feed is out of date: A')]]);
    expect((await open()).map((i) => [i.label, i.runCount]).sort()).toEqual([
      ['Stock feed is out of date: A', 2],
      ['Stock feed is out of date: B', 1]
    ]);
  });

  test('keeps workflows, environments and levels apart', async () => {
    await run([[error('Late')]]);
    await run([[error('Late')]], { name: 'Other' });
    await run([[error('Late')]], { environment: 'staging' });
    await run([[{ label: 'Late', level: 'warn' }]]);
    expect(await open()).toHaveLength(4);
  });

  test('a key keeps one issue as the label changes', async () => {
    await run([[error('2 lines off', 'lines')]], { at: ago(1000) });
    await run([[error('3 lines off', 'lines')]]);
    expect(await only()).toMatchObject({ label: '3 lines off', runCount: 2 });
  });

  test('keeps the latest label and the right dates when a run is stored late', async () => {
    await run([[error('3 lines off', 'lines')]], { at: ago(DAY) });
    await run([[error('2 lines off', 'lines')]], { at: ago(2 * DAY) });
    expect(await only()).toMatchObject({
      label: '3 lines off',
      firstSeen: ago(2 * DAY),
      lastSeen: ago(DAY)
    });
    await run([[error('4 lines off', 'lines')]]);
    expect(await only()).toMatchObject({
      label: '4 lines off',
      firstSeen: ago(2 * DAY),
      lastSeen: NOW
    });
  });

  test('lists the most recently seen first', async () => {
    await run([[error('Older')]], { at: ago(DAY) });
    await run([[error('Newest')]]);
    await run([[error('Oldest')]], { at: ago(2 * DAY) });
    expect((await open()).map((i) => i.label)).toEqual([
      'Newest',
      'Older',
      'Oldest'
    ]);
  });

  test('keeps calculations about different things apart, by alertKey', async () => {
    const quote = (items: [supplier: string, item: string, ok: boolean][]) =>
      persistIngestedTrace(
        {
          name: 'Quote',
          environment: 'production',
          retentionPeriod: '1y',
          spans: [
            { type: 'group', name: 'Items', order: 0 },
            ...items.map(([alertKey, name, ok], i) => ({
              type: 'table' as const,
              name,
              order: i + 1,
              parentOrder: 0,
              output: {
                calculations: [
                  {
                    key: 'estimate',
                    title: name,
                    alerts: 'error',
                    alertKey,
                    lines: [
                      { key: 'total', formula: '2 * 3', value: ok ? 6 : 7 }
                    ]
                  }
                ]
              }
            }))
          ]
        } as never,
        { projectId: project, sandbox: false },
        {
          traceId: crypto.randomUUID(),
          spanIds: [0, ...items].map(() => crypto.randomUUID())
        },
        later(60_000)
      );
    await quote([
      ['globex', 'Globex small', false],
      ['globex', 'Globex large', false],
      ['initech', 'Initech small', false]
    ]);
    const found = await open();
    expect(found.map((i) => i.runCount)).toEqual([1, 1]);

    const globex = found.find((i) => i.label.startsWith('Globex'))!;
    await db
      .update(schema.issues)
      .set({ status: 'resolved', dateActioned: NOW })
      .where(eq(schema.issues.id, globex.id));
    await quote([
      ['globex', 'Globex small', true],
      ['initech', 'Initech small', false]
    ]);
    expect(await only()).toMatchObject({
      label: expect.stringMatching(/^Initech small/),
      runCount: 2
    });
  });

  test('counts a run once however many spans raise the alert', async () => {
    await run([[error('Late')], [error('Late')]]);
    expect((await only()).runCount).toBe(1);
  });

  test('names an unlabelled alert after its span', async () => {
    await run([[{ level: 'error' }]]);
    expect((await only()).label).toBe('span 0');
  });

  test('takes a trace with very many alerts, again and again', async () => {
    await rule();
    const many = Array.from({ length: 1000 }, (_, s) =>
      Array.from({ length: 10 }, (_, a) => error(`Loan ${s}-${a} failed`))
    );
    await run(many);
    const last = await run(many);
    const { data, meta } = await listIssues(project, {
      status: 'open',
      page: 1
    });
    expect(meta.total).toBe(10_000);
    expect(data[0].runCount).toBe(2);
    await deliver();
    expect(send.mock.calls[0][0].payload.total).toBe(10_000);
    await deleteTrace(project, last.traceId);
    expect((await open())[0].runCount).toBe(1);
  });

  test('ignores a redelivered trace, and the sandbox', async () => {
    const ids = await run([[error('Late')]]);
    await run([[error('Late')]], { ids });
    await run([[error('Late')]], { sandbox: true });
    expect((await only()).runCount).toBe(1);
  });

  test('groups rejected traces by workflow, leaving out the sandbox', async () => {
    const reject = (sandbox: boolean, field: string) =>
      recordIngestFailure(db, {
        projectId: project,
        traceName: 'Stock sync',
        errors: [{ path: field, message: 'Required' }],
        sandbox,
        dateExpires: later(DAY)
      });
    await reject(false, 'spans[0].name');
    await reject(false, 'spans[1].type');
    await reject(true, 'spans');
    expect(await only()).toMatchObject({
      kind: 'ingest',
      name: 'Stock sync',
      runCount: 2
    });
  });

  test('resolving one leaves the rest, and the trace, alone', async () => {
    const { traceId } = await run([[error('A'), error('B')]]);
    const a = (await open()).find((i) => i.label === 'A')!;
    await set(a.id, 'resolved');

    expect((await only()).label).toBe('B');
    expect(await detail(a.id)).toMatchObject({
      status: 'resolved',
      runs: [{ trace: traceId }]
    });
    const [span] = await db
      .select()
      .from(schema.spans)
      .where(eq(schema.spans.trace, traceId));
    expect(span.alerts).toHaveLength(2);
  });

  test('reopens when it happens again, but not for an older run stored late', async () => {
    await run([[error('Late')]], { at: ago(DAY) });
    const { id } = await only();
    await set(id, 'resolved');

    await run([[error('Late')]], { at: ago(1000) });
    expect(await detail(id)).toMatchObject({
      status: 'resolved',
      runCount: 2
    });
    await run([[error('Late')]], { at: later(60_000) });
    expect(await detail(id)).toMatchObject({
      status: 'open',
      dateReopened: later(60_000)
    });
    await set(id, 'resolved');
    expect((await detail(id))!.dateReopened).toBeNull();
  });

  test('stays muted when it happens again', async () => {
    await run([[error('Late')]]);
    const { id } = await only();
    await set(id, 'muted');
    await run([[error('Late')]], { at: later(60_000) });
    expect(await detail(id)).toMatchObject({
      status: 'muted',
      runCount: 2
    });
  });

  test('leaves out runs whose trace has expired', async () => {
    const { traceId } = await run([[error('Late')]]);
    await db
      .update(schema.traces)
      .set({ dateExpires: ago(DAY) })
      .where(eq(schema.traces.id, traceId));
    const { id } = await only();
    expect(await detail(id)).toMatchObject({
      runCount: 1,
      runs: []
    });
  });

  test('says where each run raised it, leaving out other alerts', async () => {
    const late = {
      ...error('3 days late', 'late'),
      checks: [{ target: 'Days', value: 3 }]
    };
    await run([[error('Empty')], [late, error('2 days late', 'late')]]);
    const issue = (await open()).find((i) => i.label.endsWith('late'))!;
    const found = (await detail(issue.id))!;
    expect(found.runs).toEqual([
      expect.objectContaining({
        alertCount: 2,
        alerts: [
          expect.objectContaining({
            label: '3 days late',
            checks: [{ target: 'Days', value: 3 }]
          }),
          expect.objectContaining({ label: '2 days late', checks: [] })
        ]
      })
    ]);
    expect(found).not.toHaveProperty('fingerprint');
  });

  test('counts the checks it leaves out', async () => {
    const checks = Array.from({ length: 12 }, (_, value) => ({ value }));
    await run([[{ ...error('Late'), checks }]]);
    const { runs } = (await detail((await only()).id))!;
    expect(runs[0].alerts[0]).toMatchObject({
      checks: checks.slice(0, 10),
      checkCount: 12
    });
  });

  // 25 hours apart, so one of them is always on a different day to UTC.
  test.each(['Pacific/Kiritimati', 'Pacific/Pago_Pago'])(
    "counts runs by the project's day, including days without any: %s",
    async (timezone) => {
      const at = ago(3 * DAY);
      await run([[error('Late')]], { at });
      await run([[error('Late')]], { at });
      const { id } = await only();
      const { dailyRuns } = (await detail(id, { timezone }))!;
      expect(dailyRuns).toHaveLength(DAYS_SHOWN);
      const day = new Intl.DateTimeFormat('en-CA', { timeZone: timezone });
      expect(dailyRuns.at(-1)!.date).toBe(day.format(NOW));
      expect(dailyRuns.filter((d) => d.count > 0)).toEqual([
        { date: day.format(at), count: 2 }
      ]);
    }
  );

  test('keeps what happened to it, newest first', async () => {
    await run([[error('Late')]]);
    const { id } = await only();
    await set(id, 'muted');
    await set(id, 'open');
    await set(id, 'resolved');
    // Already resolved, so nothing happened.
    expect(await set(id, 'resolved')).toEqual([id]);
    await set(id, 'open');
    await set(id, 'resolved');
    await run([[error('Late')]], { at: later(60_000) });

    const { events } = (await detail(id))!;
    expect(events.map((e) => [e.type, e.author?.email ?? null])).toEqual([
      ['recurred', null],
      ['resolved', owner.email],
      ['reopened', owner.email],
      ['resolved', owner.email],
      ['unmuted', owner.email],
      ['muted', owner.email]
    ]);
  });

  test('comments can be deleted only by whoever wrote them', async () => {
    await run([[error('Late')]]);
    const { id } = await only();
    const other = await seedUser();
    expect(
      await addComment(project, id, { body: 'On it', userId: owner.id })
    ).toBe(true);
    const [comment] = (await detail(id))!.events;
    expect(comment).toMatchObject({
      type: 'commented',
      body: 'On it',
      author: { email: owner.email },
      mine: true
    });
    expect((await detail(id, { userId: other.id }))!.events[0].mine).toBe(
      false
    );

    expect(await deleteComment(project, id, comment.id, other.id)).toBe(false);
    expect((await detail(id))!.events).toHaveLength(1);
    expect(await deleteComment(project, id, comment.id, owner.id)).toBe(true);
    expect((await detail(id))!.events).toEqual([]);
  });

  test("a status change can't be deleted as if it were a comment", async () => {
    await run([[error('Late')]]);
    const { id } = await only();
    await set(id, 'resolved');
    const [event] = (await detail(id))!.events;
    expect(await deleteComment(project, id, event.id, owner.id)).toBe(false);
  });

  test('comments outlast the account of whoever wrote them', async () => {
    await run([[error('Late')]]);
    const { id } = await only();
    const leaver = await seedUser();
    await addComment(project, id, { body: 'On it', userId: leaver.id });
    await db.delete(schema.users).where(eq(schema.users.id, leaver.id));
    expect((await detail(id))!.events).toMatchObject([
      { body: 'On it', author: null, mine: false }
    ]);
  });

  test("can't reach another project's issue", async () => {
    await run([[error('Late')]]);
    const { id } = await only();
    const other = await seedProject();
    expect(await detail(id, { from: other.id })).toBeNull();
    expect(
      await setIssueStatus(other.id, [id], {
        status: 'resolved',
        userId: owner.id
      })
    ).toEqual([]);
    expect(
      await addComment(other.id, id, { body: 'On it', userId: owner.id })
    ).toBe(false);
    await addComment(project, id, { body: 'On it', userId: owner.id });
    const { status, events } = (await detail(id))!;
    expect(await deleteComment(other.id, id, events[0].id, owner.id)).toBe(
      false
    );
    expect(status).toBe('open');
    expect((await detail(id))!.events).toHaveLength(1);
  });

  test('deleting a trace takes it out of its issues', async () => {
    const first = await run([[error('Late')]]);
    const second = await run([[error('Late')]]);
    await deleteTrace(project, first.traceId);
    expect((await only()).runCount).toBe(1);
    await deleteTrace(project, second.traceId);
    expect(await open()).toEqual([]);
  });
});

describe('alert emails', () => {
  test('sends one for a new issue, then nothing while it carries on', async () => {
    await rule();
    await run([[error('Late')]]);
    await deliver();
    expect(sent()).toEqual([{ to: owner.email, labels: ['Late'] }]);

    await run([[error('Late')]], { at: later(GAP_MS) });
    await deliver(later(GAP_MS));
    expect(send).toHaveBeenCalledTimes(1);
  });

  test('sends again once it comes back from being resolved, or a quiet week', async () => {
    await rule();
    await run([[error('Resolved')], [error('Quiet')]], { at: ago(8 * DAY) });
    await deliver(ago(8 * DAY));
    const resolved = (await open()).find((i) => i.label === 'Resolved')!;
    await set(resolved.id, 'resolved');

    await run([[error('Resolved')], [error('Quiet')]], { at: later(60_000) });
    await deliver(later(60_000));
    expect(
      send.mock.calls[1][0].payload.items.map((i) => [i.label, i.reason]).sort()
    ).toEqual([
      ['Quiet', 'returned'],
      ['Resolved', 'reopened']
    ]);
  });

  test("doesn't send a new issue resolved before its email went, unless every run is wanted", async () => {
    await rule();
    await run([[error('Fixed')]]);
    await set((await only()).id, 'resolved');
    await deliver();
    expect(send).not.toHaveBeenCalled();

    await rule({ frequency: 'every' });
    await run([[error('Payment failed')]]);
    await set((await only()).id, 'resolved');
    await deliver();
    expect(sent()).toEqual([{ to: owner.email, labels: ['Payment failed'] }]);
  });

  test('lists errors before warnings, each most recent first', async () => {
    await rule({ level: 'warn' });
    await run([[{ label: 'Warning', level: 'warn' }]]);
    await run([[error('Older error')]], { at: ago(2000) });
    await run([[error('Newer error')]], { at: ago(1000) });
    await deliver();
    expect(sent()[0].labels).toEqual(['Newer error', 'Older error', 'Warning']);
  });

  test('holds what follows for the gap, then sends it together', async () => {
    await rule();
    await run([[error('First')]]);
    await deliver();
    await run([[error('Second')]]);
    await run([[error('Third')]]);
    await deliver(later(GAP_MS - 1000));
    expect(send).toHaveBeenCalledTimes(1);

    await deliver(later(GAP_MS));
    expect(send).toHaveBeenCalledTimes(2);
    expect(sent()[1].labels.sort()).toEqual(['Second', 'Third']);
  });

  test('sends every affected run to a rule that asks for it', async () => {
    await rule({ frequency: 'every' });
    await run([[error('Dishonoured')]]);
    await deliver();
    await run([[error('Dishonoured')]]);
    await run([[error('Dishonoured')]]);
    await deliver(later(GAP_MS));
    expect(send.mock.calls[1][0].payload.items).toMatchObject([
      { label: 'Dishonoured', reason: null, runs: 2 }
    ]);
  });

  test('sends nothing for a muted issue, even for every run', async () => {
    await rule({ frequency: 'every' });
    await run([[error('Noisy')]]);
    await set((await only()).id, 'muted');
    await run([[error('Noisy')]]);
    await deliver();
    expect(send).not.toHaveBeenCalled();
  });

  test('applies level, environment and workflow', async () => {
    await rule({
      environments: ['production'],
      workflows: ['Stock sync']
    });
    await run([[{ label: 'Only a warning', level: 'warn' }]]);
    await run([[error('Staging')]], { environment: 'staging' });
    await run([[error('Other workflow')]], { name: 'Other' });
    await run([[error('Wanted')]]);
    await deliver();
    expect(sent()).toEqual([{ to: owner.email, labels: ['Wanted'] }]);
  });

  test('tells a rule for one environment about rejected traces', async () => {
    await rule({ environments: ['production'] });
    await recordIngestFailure(db, {
      projectId: project,
      traceName: null,
      errors: [],
      sandbox: false,
      dateExpires: later(DAY)
    });
    await deliver(later(60_000));
    expect(sent()).toEqual([
      { to: owner.email, labels: ['Traces are being rejected'] }
    ]);
  });

  test('sends one email to someone on several rules, and none to someone who left', async () => {
    const member = await seedUser();
    await db
      .insert(schema.teamMembers)
      .values({ team: team.id, user: member.id, role: 'member' });
    await rule({ recipients: [owner.id, member.id] });
    await rule({ level: 'warn' });
    await db
      .delete(schema.teamMembers)
      .where(eq(schema.teamMembers.user, member.id));
    await run([[error('Late')]]);
    await deliver();
    expect(sent()).toEqual([{ to: owner.email, labels: ['Late'] }]);
  });

  test('lists a few of very many, and counts the rest', async () => {
    await rule();
    await run([
      Array.from({ length: MAX_ITEMS + 5 }, (_, i) => error(`Loan ${i} failed`))
    ]);
    await deliver();
    const [{ payload }] = send.mock.calls[0];
    expect(payload.items).toHaveLength(MAX_ITEMS);
    expect(payload.total).toBe(MAX_ITEMS + 5);
  });

  test("one project's failure holds up only its own", async () => {
    await rule();
    await run([[error('First')]]);
    ({ id: project } = await seedProject({ team: team.id }));
    await rule();
    await run([[error('Second')]]);

    vi.spyOn(db, 'transaction').mockRejectedValueOnce(new Error('Broken'));
    await deliver();
    expect(send).toHaveBeenCalledTimes(1);
    // Nothing was lost: it goes next time.
    await deliver();
    expect(
      sent()
        .flatMap((e) => e.labels)
        .sort()
    ).toEqual(['First', 'Second']);
  });

  test("doesn't send what happened before the first rule", async () => {
    await run([[error('Before')]]);
    await rule({ frequency: 'every' });
    await deliver();
    expect(send).not.toHaveBeenCalled();
  });
});

describe('deleting a trace', () => {
  const stored = async () =>
    (await db.select().from(schema.alertEmails)).map((e) => {
      const { items, total } = e.payload as AlertPayload;
      return { labels: items.map((i) => i.label).sort(), total };
    });

  test('takes issues only it had out of emails, queued or sent', async () => {
    await rule();
    const { traceId } = await run([[error('Ada is late'), error('Shared')]]);
    await run([[error('Shared')]]);
    await deliver();
    await run([[error('Ada is late', 'other')]]);
    await queueDue(later(GAP_MS));
    expect(await stored()).toHaveLength(2);

    await deleteTrace(project, traceId);
    expect(await stored()).toEqual(
      expect.arrayContaining([
        { labels: ['Shared'], total: 1 },
        // The same label, but another trace's.
        { labels: ['Ada is late'], total: 1 }
      ])
    );
  });

  test('never sends a queued email left with nothing to say', async () => {
    await rule();
    const { traceId } = await run([[error('Ada is late')]]);
    await queueDue(NOW);
    await deleteTrace(project, traceId);
    await sendDue(() => NOW);
    expect(await stored()).toEqual([]);
    expect(send).not.toHaveBeenCalled();
  });

  test('gives an issue that carries on the label of its latest other run', async () => {
    await rule();
    await run([[error('Bob is late', 'late')]], { at: ago(2000) });
    const { traceId } = await run([[error('Ada is late', 'late')]], {
      at: ago(1000)
    });
    await deliver();
    expect(await stored()).toEqual([{ labels: ['Ada is late'], total: 1 }]);

    await deleteTrace(project, traceId);
    expect(await only()).toMatchObject({ label: 'Bob is late', runCount: 1 });
    expect(await stored()).toEqual([{ labels: ['Bob is late'], total: 1 }]);
  });

  test('relabels an email even once the issue has moved on', async () => {
    await rule();
    const { traceId } = await run([[error('Ada is late', 'late')]], {
      at: ago(1000)
    });
    await deliver();
    await run([[error('Bob is late', 'late')]]);
    await deleteTrace(project, traceId);
    expect(await stored()).toEqual([{ labels: ['Bob is late'], total: 1 }]);
  });

  test("falls back to the key when no other run's trace is kept", async () => {
    const expired = await run([[error('Bob is late', 'late')]], {
      at: ago(1000)
    });
    const { traceId } = await run([[error('Ada is late', 'late')]]);
    // As purge does, leaving the issue's count.
    await db.delete(schema.traces).where(eq(schema.traces.id, expired.traceId));
    await deleteTrace(project, traceId);
    expect(await only()).toMatchObject({ label: 'late', runCount: 1 });
  });
});

describe('alert rules', () => {
  test('forgets a recipient whose account is deleted', async () => {
    const member = await seedUser();
    await db
      .insert(schema.teamMembers)
      .values({ team: team.id, user: member.id, role: 'member' });
    await rule({ recipients: [owner.id, member.id] });
    await db.delete(schema.users).where(eq(schema.users.id, member.id));
    expect((await listAlertRules(project))[0].recipients).toEqual([owner.id]);
  });

  test('keeps the rule as it was when a change is refused', async () => {
    const { id, dateCreated: _c, dateUpdated: _u, ...input } = await rule();
    const stranger = await seedUser();
    await expect(
      updateAlertRule(project, team, id, {
        ...input,
        level: 'warn',
        recipients: [stranger.id]
      })
    ).rejects.toThrow('Choose someone on the team');
    expect(await listAlertRules(project)).toMatchObject([
      { level: 'error', recipients: [owner.id] }
    ]);
  });

  test('stops at the most a project can have', async () => {
    for (let i = 0; i < MAX_RULES; i++) {
      await rule();
    }
    await expect(rule()).rejects.toThrow(`at most ${MAX_RULES}`);
  });

  test('keeps only recipients on the team, and needs one', async () => {
    const stranger = await seedUser();
    expect(
      (await rule({ recipients: [owner.id, stranger.id] })).recipients
    ).toEqual([owner.id]);
    await expect(rule({ recipients: [stranger.id] })).rejects.toThrow(
      'Choose someone on the team'
    );
  });

  test('changes and deletes only its own project’s rules', async () => {
    const { id, dateCreated: _c, dateUpdated: _u, ...input } = await rule();
    const other = await seedProject();
    const changes = { ...input, level: 'warn' as const };
    expect(await updateAlertRule(other.id, team, id, changes)).toBeNull();
    expect(await deleteAlertRule(other.id, id)).toBe(false);

    expect(await updateAlertRule(project, team, id, changes)).toMatchObject({
      level: 'warn'
    });
    expect(await deleteAlertRule(project, id)).toBe(true);
    expect(await listAlertRules(project)).toEqual([]);
  });
});
