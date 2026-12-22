import { describe, expect, test, vi } from 'vitest';
import * as schema from 'db';
import { rollupProjectDay } from 'db/rollups';

vi.mock('./database', async () =>
  (await import('@/test/database')).mockDatabase()
);

const { default: db } = await import('./database');
const { insertTrace } = await import('db/testFixtures');
const { seedProject } = await import('@/test/seed');
const {
  deleteTrace,
  getProjectTraces,
  getTrace,
  getTraceEnvironments,
  getTraceFilterKeys
} = await import('./traces');

const AT = new Date('2026-09-22T12:00:00Z');
const PAST = new Date('2020-01-01T00:00:00Z');
const FUTURE = new Date('2099-01-01T00:00:00Z');

type TraceInput = Partial<Parameters<typeof insertTrace>[1]>;

async function addTrace(project: string, trace: TraceInput = {}) {
  return insertTrace(db as never, {
    project,
    dateCreated: AT,
    spans: [],
    ...trace
  });
}

async function addExpired(project: string) {
  const [{ id }] = await db
    .insert(schema.traces)
    .values({
      project,
      name: 'Expired',
      environment: 'expired-env',
      metadata: { expiredKey: 'x' },
      dateExpires: PAST
    })
    .returning();
  return id;
}

async function addSandbox(
  project: string,
  values: Partial<typeof schema.sandboxTraces.$inferInsert> = {},
  spans: Omit<typeof schema.sandboxSpans.$inferInsert, 'trace'>[] = []
) {
  const [{ id }] = await db
    .insert(schema.sandboxTraces)
    .values({ project, name: 'Sandbox run', dateExpires: FUTURE, ...values })
    .returning();
  if (spans.length > 0) {
    await db
      .insert(schema.sandboxSpans)
      .values(spans.map((s) => ({ ...s, trace: id })));
  }
  return id;
}

const warn = [{ status: 'warn', label: 'Referred' }];
const error = [{ status: 'error', label: 'Blocked' }];

// A shown group, a hidden group, and a hidden span on its own.
const MIXED_SPANS = [
  { order: 0, type: 'group' as const, name: 'Shown group' },
  { order: 1, parentOrder: 0, name: 'Shown child', public: true },
  { order: 2, type: 'group' as const, name: 'Hidden group' },
  { order: 3, parentOrder: 2, name: 'Hidden child', public: false },
  { order: 4, name: 'Hidden', public: false }
];

describe('getTrace', () => {
  test('returns its spans in order, each with who can see it', async () => {
    const { id: project } = await seedProject();
    const id = await addTrace(project, {
      spans: [...MIXED_SPANS].reverse()
    });

    const trace = await getTrace(project, id);

    expect(trace?.id).toBe(id);
    // A group is stored as not public, and shown when a span in it is.
    expect(trace?.spans.map((s) => [s.name, s.visibility])).toEqual([
      ['Shown group', 'portal'],
      ['Shown child', 'portal'],
      ['Hidden group', 'internal'],
      ['Hidden child', 'internal'],
      ['Hidden', 'internal']
    ]);
    expect(trace?.spans[0]).not.toHaveProperty('public');
  });

  test('sends a portal only the spans it can see', async () => {
    const { id: project } = await seedProject();
    const id = await addTrace(project, { spans: MIXED_SPANS });
    const trace = await getTrace(project, id, false, { metadataFilter: null });
    expect(trace?.spans.map((s) => s.name)).toEqual([
      'Shown group',
      'Shown child'
    ]);
  });

  test("keeps a portal to its filter's traces and its shared workflows", async () => {
    const { id: project } = await seedProject();
    const acme = await addTrace(project, { metadata: { customer: 'ACME' } });
    const globex = await addTrace(project, {
      name: 'Nightly import',
      metadata: { customer: 'Globex' }
    });
    const portal = { metadataFilter: { customer: 'ACME' } };

    expect((await getTrace(project, acme, false, portal))?.id).toBe(acme);
    expect(await getTrace(project, globex, false, portal)).toBeNull();
    expect(
      (
        await getTrace(project, globex, false, {
          ...portal,
          sharedWorkflows: ['Nightly import']
        })
      )?.id
    ).toBe(globex);
  });

  test("is null once expired, or for another project's", async () => {
    const { id: project } = await seedProject();
    const { id: other } = await seedProject();
    const id = await addTrace(project);
    expect(await getTrace(other, id)).toBeNull();
    expect(await getTrace(project, await addExpired(project))).toBeNull();
  });

  test('reads sandbox traces apart from live ones', async () => {
    const { id: project } = await seedProject();
    const id = await addSandbox(project, {}, [
      { type: 'llm', name: 'chat', order: 0, public: false }
    ]);
    expect((await getTrace(project, id, true))?.spans).toMatchObject([
      { name: 'chat', visibility: 'internal' }
    ]);
    expect(await getTrace(project, id)).toBeNull();
    const expired = await addSandbox(project, { dateExpires: PAST });
    expect(await getTrace(project, expired, true)).toBeNull();
  });

  test("sends a portal a calculation's values without its checks, and the team everything", async () => {
    const { id: project } = await seedProject();
    const line = {
      key: 'a',
      status: 'fail',
      formula: '1 + 1',
      value: '3',
      evaluated: '2',
      difference: '-1'
    };
    const id = await addTrace(project, {
      spans: [
        {
          order: 0,
          type: 'table',
          name: 'Total',
          output: {
            calculations: [
              { key: 'c', lines: [{ key: 'a', formula: '1 + 1', value: 3 }] }
            ],
            results: [
              {
                key: 'c',
                evaluator: '1.0.0',
                primary: 'a',
                lines: [line],
                coverage: { fail: 1 },
                reconciliations: { within: 0, outside: 0, largest: null },
                problems: []
              }
            ]
          }
        }
      ]
    });
    const lineOf = (trace: Awaited<ReturnType<typeof getTrace>>) =>
      (trace?.spans[0].output as { results: { lines: unknown[] }[] }).results[0]
        .lines[0];

    expect(
      lineOf(await getTrace(project, id, false, { metadataFilter: null }))
    ).toEqual({ key: 'a', status: 'stated', value: '3', formula: '1 + 1' });
    expect(lineOf(await getTrace(project, id))).toEqual(line);
  });
});

describe('getProjectTraces', () => {
  const names = async (...args: Parameters<typeof getProjectTraces>) =>
    (await getProjectTraces(...args)).data.map((t) => t.name);

  test('pages through unexpired traces, newest first', async () => {
    const { id: project } = await seedProject();
    for (let i = 1; i <= 3; i++) {
      await addTrace(project, {
        name: `Run ${i}`,
        dateCreated: new Date(AT.getTime() + i * 1000)
      });
    }
    await addExpired(project);
    await addTrace((await seedProject()).id);

    expect(await names(project, 1, 2)).toEqual(['Run 3', 'Run 2']);
    expect(await names(project, 2, 2)).toEqual(['Run 1']);
    expect((await getProjectTraces(project, 2, 2)).total).toBe(3);
  });

  test.each([
    ['live', false],
    ['sandbox', true]
  ])(
    'narrows %s traces by name, metadata and environment',
    async (_, sandbox) => {
      const { id: project } = await seedProject();
      const add = (
        name: string,
        environment: string,
        metadata: Record<string, string>
      ) =>
        sandbox
          ? addSandbox(project, { name, environment, metadata })
          : addTrace(project, { name, environment, metadata });
      await add('Quote', 'production', { customer: 'ACME' });
      await add('Quote', 'staging', { customer: 'ACME' });
      await add('Quote', 'production', { customer: 'Globex' });
      await add('Invoice', 'production', { customer: 'ACME' });

      const total = async (name?: string, values?: Record<string, string[]>) =>
        (
          await getProjectTraces(
            project,
            1,
            20,
            name,
            values && { values, match: 'all' },
            sandbox
          )
        ).total;

      expect(await total()).toBe(4);
      expect(await total('quo')).toBe(3);
      expect(await total(undefined, { customer: ['ACME'] })).toBe(3);
      expect(await total('quote', { customer: ['ACME'] })).toBe(2);
      expect(
        await total('quote', {
          customer: ['ACME'],
          environment: ['production']
        })
      ).toBe(1);
    }
  );

  test("marks each with its worst span's alert", async () => {
    const { id: project } = await seedProject();
    await addTrace(project, {
      name: 'both',
      spans: [
        { order: 0, name: 'a', alerts: warn },
        { order: 1, name: 'b', alerts: error }
      ]
    });
    await addTrace(project, {
      name: 'warned',
      spans: [{ order: 0, name: 'a', alerts: warn }]
    });
    await addTrace(project, {
      name: 'fine',
      spans: [{ order: 0, name: 'a' }]
    });
    const { data } = await getProjectTraces(project, 1, 20);
    expect(
      Object.fromEntries(data.map((t) => [t.name, t.alertStatus]))
    ).toEqual({ both: 'error', warned: 'warn', fine: null });
  });

  // An alert from a span the member can't open would leak that it exists.
  test("doesn't tell a portal of alerts on spans it can't see", async () => {
    const { id: project } = await seedProject();
    await addTrace(project, {
      spans: [
        { order: 0, name: 'seen', alerts: warn },
        { order: 1, name: 'unseen', alerts: error, public: false }
      ]
    });
    const status = async (portal?: { metadataFilter: null }) =>
      (
        await getProjectTraces(
          project,
          1,
          20,
          undefined,
          undefined,
          false,
          portal
        )
      ).data[0].alertStatus;
    expect(await status()).toBe('error');
    expect(await status({ metadataFilter: null })).toBe('warn');
  });
});

describe('deleteTrace', () => {
  test("deletes only the project's own", async () => {
    const { id: project } = await seedProject();
    const id = await addTrace(project);
    expect(await deleteTrace((await seedProject()).id, id)).toBe(false);
    expect(await getTrace(project, id)).not.toBeNull();

    expect(await deleteTrace(project, id)).toBe(true);
    expect(await getTrace(project, id)).toBeNull();
    expect(await deleteTrace(project, id)).toBe(false);
  });

  test('deletes from the sandbox only when asked to', async () => {
    const { id: project } = await seedProject();
    const id = await addSandbox(project);
    expect(await deleteTrace(project, id)).toBe(false);
    expect(await deleteTrace(project, id, true)).toBe(true);
    expect(await getTrace(project, id, true)).toBeNull();
  });

  test('takes it out of the report rollups too', async () => {
    const { id: project } = await seedProject();
    const id = await addTrace(project);
    await addTrace(project);
    const date = '2026-09-22';
    const dayStart = new Date(`${date}T00:00:00Z`);
    await rollupProjectDay(db as never, {
      project,
      date,
      dayStart,
      dayEnd: new Date(dayStart.getTime() + 86_400_000),
      timezone: 'UTC'
    });
    const rolledUp = async () =>
      (await db.select().from(schema.projectTraceSummaries))
        .filter((s) => s.project === project && s.portal === null)
        .map((s) => s.totalTraces);
    expect(await rolledUp()).toEqual([2]);

    await deleteTrace(project, id);
    expect(await rolledUp()).toEqual([1]);
  });
});

describe('what traces can be filtered by', () => {
  test.each([
    ['live', false],
    ['sandbox', true]
  ])('is each key and environment %s traces have, once', async (_, sandbox) => {
    const { id: project } = await seedProject();
    for (const [environment, metadata] of [
      ['staging', { env: 'x', customer: 'ACME' }],
      ['production', { customer: 'Globex' }],
      [null, null]
    ] as const) {
      await (sandbox
        ? addSandbox(project, { environment, metadata })
        : addTrace(project, { environment, metadata }));
    }
    await addExpired(project);
    await addSandbox(project, {
      environment: 'expired-env',
      metadata: { expiredKey: 'x' },
      dateExpires: PAST
    });

    expect(await getTraceFilterKeys(project, sandbox)).toEqual([
      'customer',
      'env'
    ]);
    expect(await getTraceEnvironments(project, sandbox)).toEqual([
      'production',
      'staging'
    ]);
  });

  test('is limited, in a portal, to the traces it can see', async () => {
    const { id: project } = await seedProject();
    await addTrace(project, {
      environment: 'production',
      metadata: { customer: 'ACME' }
    });
    await addTrace(project, {
      environment: 'secret',
      metadata: { customer: 'Globex', secret: 'x' }
    });
    const portal = { metadataFilter: { customer: 'ACME' } };
    expect(await getTraceFilterKeys(project, false, portal)).toEqual([
      'customer'
    ]);
    expect(await getTraceEnvironments(project, false, portal)).toEqual([
      'production'
    ]);
    // An empty filter is no filter.
    expect(
      await getTraceFilterKeys(project, false, { metadataFilter: {} })
    ).toEqual(['customer', 'secret']);
  });
});
