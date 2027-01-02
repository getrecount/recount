import { beforeEach, describe, expect, test, vi } from 'vitest';
import { asc, eq } from 'drizzle-orm';
import * as schema from 'db';
import { entitlementsFor } from '@/test/entitlementsFor';

vi.mock('./database', async () =>
  (await import('@/test/database')).mockDatabase()
);

const { default: db } = await import('./database');
const { seedProject } = await import('@/test/seed');
const {
  buildIngestResult,
  capRetentionPeriod,
  createIngestFunctions,
  parseIngestQueueMessage
} = await import('./ingest');

const { persistIngestedTrace } = createIngestFunctions(db);

type Persist = Parameters<typeof persistIngestedTrace>;

const baseDateCreated = new Date('2026-01-15T00:00:00.000Z');
const FUTURE = new Date('2099-01-01T00:00:00Z');
// As in ingest.ts.
const SANDBOX_LIMIT = 100;

const baseBody = {
  name: 'my-trace',
  retentionPeriod: '1y' as const,
  spans: []
};

const baseCtx = { projectId: 'project-1', sandbox: false };
const baseIds = { traceId: 'trace-1', spanIds: ['span-1'] };

const jsonSpan = {
  type: 'json' as const,
  name: 'my-span',
  order: 0,
  public: false
};
const spanBody = { ...baseBody, spans: [jsonSpan] };

const usagePeriod = {
  start: new Date('2026-01-01T00:00:00Z'),
  end: new Date('2026-02-01T00:00:00Z')
};

let project: string;
let team: string;

beforeEach(async () => {
  ({ id: project, team } = await seedProject());
});

const newIds = (spans: number) => ({
  traceId: crypto.randomUUID(),
  spanIds: Array.from({ length: spans }, () => crypto.randomUUID())
});

async function persist({
  body = spanBody,
  ctx = {},
  ids = newIds(body.spans.length),
  dateCreated = new Date()
}: {
  body?: Persist[0];
  ctx?: Partial<Persist[1]>;
  ids?: Persist[2];
  dateCreated?: Date;
} = {}) {
  return persistIngestedTrace(
    body,
    { projectId: project, sandbox: false, ...ctx },
    ids,
    dateCreated
  );
}

const storedTraces = () =>
  db.select().from(schema.traces).where(eq(schema.traces.project, project));
const storedSpans = async () => {
  const [{ id }] = await storedTraces();
  return db
    .select()
    .from(schema.spans)
    .where(eq(schema.spans.trace, id))
    .orderBy(asc(schema.spans.order));
};
const usage = async () =>
  (
    await db
      .select()
      .from(schema.usageRecords)
      .where(eq(schema.usageRecords.team, team))
  ).map((u) => u.spansIngested);

describe('persistIngestedTrace', () => {
  test('stores the trace and its spans under the ids it was given', async () => {
    const ids = newIds(2);
    const result = await persist({
      ids,
      body: {
        ...baseBody,
        spans: [
          { ...jsonSpan, description: 'does something useful', public: true },
          { ...jsonSpan, name: 'plain', order: 1 }
        ]
      }
    });

    expect(await storedTraces()).toMatchObject([
      { id: ids.traceId, name: 'my-trace' }
    ]);
    const spans = await storedSpans();
    expect(spans).toMatchObject([
      {
        id: ids.spanIds[0],
        name: 'my-span',
        description: 'does something useful',
        public: true,
        alerts: null
      },
      { id: ids.spanIds[1], name: 'plain', description: null, public: false }
    ]);
    expect(result?.trace.id).toBe(ids.traceId);
    expect(result?.spans).toHaveLength(2);
  });

  // The queue delivers at least once.
  test('does nothing for a message delivered again', async () => {
    const ids = newIds(1);
    const ctx = { teamId: team, maxRetentionDays: null, usagePeriod };
    await persist({ ids, ctx });
    expect(await persist({ ids, ctx })).toBeNull();
    expect(await storedTraces()).toHaveLength(1);
    expect(await storedSpans()).toHaveLength(1);
    expect(await usage()).toEqual([1]);
  });

  test('stores nothing when any of it fails', async () => {
    const ids = { traceId: crypto.randomUUID(), spanIds: ['not-a-uuid'] };
    await expect(persist({ ids })).rejects.toThrow();
    expect(await storedTraces()).toEqual([]);
  });

  test('stores each alert with its level as its status', async () => {
    await persist({
      body: {
        ...baseBody,
        spans: [
          {
            ...jsonSpan,
            alerts: [
              {
                label: 'Over threshold',
                level: 'error',
                checks: [{ target: 'x', value: 1 }]
              },
              { label: 'Just a flag', level: 'warn' }
            ]
          }
        ]
      }
    });
    const [{ alerts }] = await storedSpans();
    expect(alerts).toMatchObject([
      { status: 'error', checks: [{ target: 'x', value: 1 }] },
      { status: 'warn', checks: [] }
    ]);
  });

  describe('usage', () => {
    const ctx = () => ({ teamId: team, maxRetentionDays: null, usagePeriod });

    test("adds each trace's spans to the period's, not counting groups", async () => {
      await persist({ ctx: ctx() });
      await persist({
        ctx: ctx(),
        body: {
          ...baseBody,
          spans: [
            { type: 'group', name: 'Checks', order: 0, public: false },
            { ...jsonSpan, order: 1, parentOrder: 0 },
            { ...jsonSpan, order: 2, parentOrder: 0 }
          ]
        }
      });
      expect(await usage()).toEqual([3]);
    });

    test("isn't recorded without a usage period, or for the sandbox", async () => {
      await persist({ ctx: { ...ctx(), usagePeriod: undefined } });
      await persist({ ctx: { ...ctx(), sandbox: true } });
      expect(await usage()).toEqual([]);
    });
  });

  describe('late writes', () => {
    const MINUTE = 60 * 1000;
    const flagged = async () =>
      (
        await db
          .select()
          .from(schema.projectSummaryDays)
          .where(eq(schema.projectSummaryDays.project, project))
      ).filter((d) => d.lateWriteAt).length;

    test('flag the day for a re-roll when stored long after receipt', async () => {
      await persist({ dateCreated: new Date(Date.now() - 45 * MINUTE) });
      expect(await flagged()).toBe(1);
    });

    test("don't include prompt ones, or the sandbox's", async () => {
      await persist();
      await persist({
        ctx: { sandbox: true },
        dateCreated: new Date(Date.now() - 45 * MINUTE)
      });
      expect(await flagged()).toBe(0);
    });
  });

  describe('in the sandbox', () => {
    const sandboxed = () =>
      db
        .select()
        .from(schema.sandboxTraces)
        .where(eq(schema.sandboxTraces.project, project));

    test('keeps traces a day whatever was asked, apart from live ones', async () => {
      const dateCreated = new Date();
      const result = await persist({ ctx: { sandbox: true }, dateCreated });
      expect(await storedTraces()).toEqual([]);
      expect(await sandboxed()).toMatchObject([
        { dateExpires: new Date(dateCreated.getTime() + 24 * 60 * 60 * 1000) }
      ]);
      expect(result?.spans).toMatchObject([{ name: 'my-span', public: false }]);
    });

    test("keeps only the project's latest traces", async () => {
      const { id: other } = await seedProject();
      const old = (p: string, i: number) => ({
        project: p,
        name: `Old ${i}`,
        dateCreated: new Date(Date.now() - (i + 1) * 1000),
        dateExpires: FUTURE
      });
      await db
        .insert(schema.sandboxTraces)
        .values([
          ...Array.from({ length: SANDBOX_LIMIT }, (_, i) => old(project, i)),
          old(other, SANDBOX_LIMIT)
        ]);

      await persist({ ctx: { sandbox: true } });

      const names = (await sandboxed()).map((t) => t.name);
      expect(names).toHaveLength(SANDBOX_LIMIT);
      expect(names).toContain('my-trace');
      expect(names).not.toContain(`Old ${SANDBOX_LIMIT - 1}`);
      const others = await db
        .select()
        .from(schema.sandboxTraces)
        .where(eq(schema.sandboxTraces.project, other));
      expect(others).toHaveLength(1);
    });
  });

  describe("the team's retention limit", () => {
    const keptFor = async (ctx: Partial<Persist[1]>) => {
      await persist({ ctx });
      return (await storedTraces())[0].retentionPeriod;
    };

    test('shortens what was asked for', async () => {
      expect(await keptFor({ maxRetentionDays: 90 })).toBe('90d');
    });

    test('is looked up for a message queued without it', async () => {
      await schema.setTeamEntitlements(
        db as never,
        team,
        entitlementsFor('none')
      );
      expect(await keptFor({ teamId: team })).toBe('7d');
    });

    test("doesn't apply when null, or with no team to look it up for", async () => {
      expect(await keptFor({ maxRetentionDays: null })).toBe('1y');
      ({ id: project, team } = await seedProject());
      expect(await keptFor({})).toBe('1y');
    });
  });
});

describe('capRetentionPeriod', () => {
  test('returns the requested period within the limit', () => {
    expect(capRetentionPeriod('7d', 7)).toBe('7d');
    expect(capRetentionPeriod('1d', 7)).toBe('1d');
    expect(capRetentionPeriod('90d', 90)).toBe('90d');
  });

  test('caps to the longest period within the limit', () => {
    expect(capRetentionPeriod('30d', 7)).toBe('7d');
    expect(capRetentionPeriod('1y', 7)).toBe('7d');
    expect(capRetentionPeriod('1y', 90)).toBe('90d');
    expect(capRetentionPeriod('1y', 100)).toBe('90d');
  });

  test('keeps what was asked without a limit', () => {
    expect(capRetentionPeriod('1y', null)).toBe('1y');
  });

  test('falls back to a day under the shortest period', () => {
    expect(capRetentionPeriod('7d', 0)).toBe('1d');
  });
});

describe('parseIngestQueueMessage', () => {
  test('revives dateCreated and usagePeriod dates on a trace message', () => {
    const raw = JSON.stringify({
      kind: 'trace',
      traceId: 'trace-1',
      spanIds: ['span-1'],
      dateCreated: '2024-01-15T00:00:00.000Z',
      body: spanBody,
      ctx: {
        ...baseCtx,
        usagePeriod: {
          start: '2024-01-01T00:00:00.000Z',
          end: '2024-01-31T00:00:00.000Z'
        }
      }
    });
    const parsed = parseIngestQueueMessage(raw);
    if (parsed.kind !== 'trace') {
      throw new Error('expected trace message');
    }
    expect(parsed.dateCreated).toBeInstanceOf(Date);
    expect(parsed.dateCreated.toISOString()).toBe('2024-01-15T00:00:00.000Z');
    expect(parsed.ctx.usagePeriod?.start).toBeInstanceOf(Date);
    expect(parsed.ctx.usagePeriod?.end).toBeInstanceOf(Date);
    expect(parsed.ctx.usagePeriod?.start.toISOString()).toBe(
      '2024-01-01T00:00:00.000Z'
    );
  });

  test('leaves a trace message without usagePeriod untouched', () => {
    const raw = JSON.stringify({
      kind: 'trace',
      traceId: 'trace-1',
      spanIds: ['span-1'],
      dateCreated: '2024-01-15T00:00:00.000Z',
      body: spanBody,
      ctx: baseCtx
    });
    const parsed = parseIngestQueueMessage(raw);
    if (parsed.kind !== 'trace') {
      throw new Error('expected trace message');
    }
    expect(parsed.ctx.usagePeriod).toBeUndefined();
  });

  test('revives dateExpires on a failure message', () => {
    const raw = JSON.stringify({
      kind: 'failure',
      projectId: 'project-1',
      traceName: 'My trace',
      errors: [{ path: 'name', message: 'Required' }],
      sandbox: false,
      dateExpires: '2024-02-01T00:00:00.000Z'
    });
    const parsed = parseIngestQueueMessage(raw);
    if (parsed.kind !== 'failure') {
      throw new Error('expected failure message');
    }
    expect(parsed.dateExpires).toBeInstanceOf(Date);
    expect(parsed.dateExpires.toISOString()).toBe('2024-02-01T00:00:00.000Z');
  });
});

describe('persistIngestedTrace - calculations', () => {
  const estimate = (extra: Record<string, unknown> = {}) => ({
    key: 'estimate',
    title: 'Estimate',
    currency: 'AUD',
    inputs: [{ key: 'days', value: 365.25 }],
    lines: [
      {
        key: 'supply',
        label: 'Supply',
        quantity: 'days',
        rate: 0.670883,
        value: 246.04
      },
      {
        key: 'total',
        kind: 'total',
        formula: "round(sum_kind('charge'), 2)",
        value: 246.04
      }
    ],
    ...extra
  });

  async function persistTable(output: unknown, alerts?: unknown[]) {
    const result = await persist({
      body: {
        ...baseBody,
        spans: [
          {
            type: 'table',
            name: 'Plan breakdown',
            order: 0,
            public: true,
            output,
            ...(alerts && { alerts })
          }
        ]
      } as never
    });
    return result!.spans[0] as {
      output: Record<string, unknown>;
      alerts: unknown[] | null;
    };
  }

  test('stores each calculation’s results beside it, and no rows', async () => {
    const span = await persistTable({ calculations: [estimate()] });
    const [result] = span.output.results as {
      key: string;
      evaluator: string;
      lines: { key: string; status: string; difference?: string }[];
    }[];
    expect(span.output.calculations).toEqual([estimate()]);
    expect(span.output.sections).toBeUndefined();
    expect(result.key).toBe('estimate');
    expect(result.evaluator).toMatch(/^\d+\.\d+\.\d+$/);
    expect(result.lines.map((l) => [l.key, l.status])).toEqual([
      ['supply', 'fail'],
      ['total', 'pass']
    ]);
  });

  test('raises no alert for a failed check unless the calculation opts in', async () => {
    expect(
      (await persistTable({ calculations: [estimate()] })).alerts
    ).toBeNull();
    const span = await persistTable({
      calculations: [estimate({ alerts: 'warn' })]
    });
    expect(span.alerts).toEqual([
      {
        key: 'estimate:mismatch',
        label: "Estimate: 1 line doesn't match its formula",
        level: 'warn',
        status: 'warn',
        origin: 'recount',
        checks: [{ target: 'Supply', value: -0.99998425 }]
      }
    ]);
  });

  test('keeps the integration’s own alerts first, beside the calculation’s', async () => {
    const span = await persistTable(
      { calculations: [estimate({ alerts: 'error' })] },
      [{ label: 'Tier period not recognised', level: 'warn' }]
    );
    expect(span.alerts?.map((a) => (a as { label: string }).label)).toEqual([
      'Tier period not recognised',
      "Estimate: 1 line doesn't match its formula"
    ]);
  });

  test('records a formula that can’t be read on its line, and keeps the trace', async () => {
    const span = await persistTable({
      calculations: [
        estimate({ lines: [{ key: 'a', formula: 'days *', value: 1 }] })
      ]
    });
    const [result] = span.output.results as {
      lines: { status: string; reason?: string }[];
    }[];
    expect(result.lines[0]).toMatchObject({
      status: 'error',
      reason: expect.any(String)
    });
  });

  test("responds with each span's visibility in place of public, a group's from its children", () => {
    const { spans: echoed } = buildIngestResult(
      {
        ...baseBody,
        spans: [
          { type: 'group' as const, name: 'Checks', order: 0 },
          {
            type: 'json' as const,
            name: 'Check',
            order: 1,
            parentOrder: 0,
            input: { x: 1 },
            public: true
          },
          { type: 'json' as const, name: 'Note', order: 2, input: { x: 1 } }
        ]
      },
      baseCtx,
      { traceId: 'trace-1', spanIds: ['span-1', 'span-2', 'span-3'] },
      baseDateCreated
    );
    expect(echoed.map((s) => [s.name, s.visibility])).toEqual([
      ['Checks', 'portal'],
      ['Check', 'portal'],
      ['Note', 'internal']
    ]);
    for (const span of echoed) {
      expect(span).not.toHaveProperty('public');
    }
  });

  test('evaluates nothing for the immediate response, only in the worker', () => {
    const { spans: echoed } = buildIngestResult(
      {
        ...baseBody,
        spans: [
          {
            type: 'table' as const,
            name: 'Plan breakdown',
            order: 0,
            output: { calculations: [estimate({ alerts: 'warn' })] }
          }
        ]
      } as never,
      baseCtx,
      baseIds,
      baseDateCreated
    );
    expect(echoed[0].output).toEqual({
      calculations: [estimate({ alerts: 'warn' })]
    });
    expect(echoed[0].alerts).toBeNull();
  });

  test('leaves a plain table untouched', async () => {
    const span = await persistTable({
      columns: ['A'],
      sections: [{ rows: [['x']] }]
    });
    expect(span.output).toEqual({
      columns: ['A'],
      sections: [{ rows: [['x']] }]
    });
  });
});
