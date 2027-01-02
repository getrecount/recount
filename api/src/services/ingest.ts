import { sql, and, eq, notInArray, desc } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import {
  traces,
  spans,
  sandboxTraces,
  sandboxSpans,
  usageRecords,
  spanType,
  markLateWrite,
  LATE_WRITE_THRESHOLD_MS,
  getTeamEntitlements,
  withSpanVisibility,
  spanOccurrences
} from 'db';
import type * as schema from 'db';

import { evaluateTableSpan } from './calculations';
import { recordIssues } from './issueRecorder';
import { capRetentionPeriod, computeExpiry } from './retention';
import type { RetentionPeriod } from './retention';

export { capRetentionPeriod } from './retention';

const SANDBOX_TRACE_LIMIT = 100;

type SpanTypeValue = (typeof spanType.enumValues)[number];

type IngestSpanAlertCheck = {
  target?: string;
  value: number;
};

type IngestSpanAlert = {
  key?: string;
  label?: string;
  level: 'warn' | 'error';
  checks?: IngestSpanAlertCheck[];
};

type IngestSpan = {
  type: SpanTypeValue;
  name: string;
  description?: string;
  input?: unknown;
  output?: unknown;
  metadata?: unknown;
  alerts?: IngestSpanAlert[];
  durationMs?: number;
  order: number;
  parentOrder?: number;
  public?: boolean;
};

type IngestBody = {
  name: string;
  environment?: string;
  metadata?: Record<string, string | number | boolean | null>;
  durationMs?: number;
  retentionPeriod: RetentionPeriod;
  spans: IngestSpan[];
};

// Only what persistence and the response need; this rides through the queue.
type IngestContext = {
  projectId: string;
  sandbox: boolean;
  teamId?: string;
  // Null means unlimited. Absent on older queued messages; looked up then.
  maxRetentionDays?: number | null;
  usagePeriod?: { start: Date; end: Date };
};

type IngestIds = {
  traceId: string;
  spanIds: string[];
};

export type DbInstance = NodePgDatabase<typeof schema>;

function resolveEnvironment(body: IngestBody): string | undefined {
  const metaEnvEntry =
    body.metadata &&
    Object.entries(body.metadata).find(
      ([k]) => k.toLowerCase() === 'environment'
    );
  return (
    body.environment ??
    (typeof metaEnvEntry?.[1] === 'string' ? metaEnvEntry[1] : undefined)
  );
}

// `persisting` is true only in the ingest worker, where calculations are
// evaluated and their alerts joined to the span's. The immediate response
// echoes spans as sent, so requests never wait on evaluation.
function buildSpanValues(
  body: IngestBody,
  ids: IngestIds,
  traceId: string,
  dateCreated: Date,
  persisting: boolean
) {
  return body.spans.map((s, i) => {
    const evaluated =
      persisting && s.type === 'table'
        ? evaluateTableSpan(s.input, s.output)
        : null;
    // Client alerts have already fired: checks are context, not thresholds.
    const clientAlerts = (s.alerts ?? []).map((a) => ({
      ...a,
      checks: a.checks ?? [],
      status: a.level
    }));
    const alerts = [...clientAlerts, ...(evaluated?.alerts ?? [])];
    return {
      id: ids.spanIds[i],
      trace: traceId,
      type: s.type,
      name: s.name,
      description: s.description,
      input: evaluated ? evaluated.input : s.input,
      output: evaluated ? evaluated.output : s.output,
      metadata: s.metadata,
      alerts: s.alerts || alerts.length > 0 ? alerts : null,
      durationMs: s.durationMs,
      order: s.order,
      parentOrder: s.parentOrder,
      public: s.public ?? false,
      dateCreated
    };
  });
}

// Pure, so the controller can respond right after enqueuing. dateCreated is
// passed in and carried through the queue so a retried message persists the
// same timestamps the client saw.
export function buildIngestResult(
  body: IngestBody,
  ctx: IngestContext,
  ids: IngestIds,
  dateCreated: Date
) {
  const resolvedEnvironment = resolveEnvironment(body);
  // As getTrace returns spans: with visibility, not `public`.
  const resultSpans = withSpanVisibility(
    buildSpanValues(body, ids, ids.traceId, dateCreated, false)
  );

  if (ctx.sandbox) {
    return {
      trace: {
        id: ids.traceId,
        project: ctx.projectId,
        name: body.name,
        metadata: body.metadata ?? null,
        environment: resolvedEnvironment ?? null,
        durationMs: body.durationMs ?? null,
        dateCreated,
        dateExpires: computeExpiry('1d', dateCreated)
      },
      spans: resultSpans
    };
  }

  const retentionPeriod = capRetentionPeriod(
    body.retentionPeriod,
    ctx.maxRetentionDays ?? null
  );

  return {
    trace: {
      id: ids.traceId,
      project: ctx.projectId,
      name: body.name,
      metadata: body.metadata ?? null,
      environment: resolvedEnvironment ?? null,
      durationMs: body.durationMs ?? null,
      retentionPeriod,
      dateCreated,
      dateExpires: computeExpiry(retentionPeriod, dateCreated)
    },
    spans: resultSpans
  };
}

export function createIngestFunctions(dbInstance: DbInstance) {
  async function purgeSandboxTraces(projectId: string): Promise<void> {
    const keepIds = dbInstance
      .select({ id: sandboxTraces.id })
      .from(sandboxTraces)
      .where(eq(sandboxTraces.project, projectId))
      .orderBy(desc(sandboxTraces.dateCreated))
      .limit(SANDBOX_TRACE_LIMIT);

    await dbInstance
      .delete(sandboxTraces)
      .where(
        and(
          eq(sandboxTraces.project, projectId),
          notInArray(sandboxTraces.id, keepIds)
        )
      );
  }

  // Keyed by caller-supplied ids with onConflictDoNothing, so a redelivered
  // message is a no-op. A trace conflict means a prior attempt fully committed.
  async function persistIngestedTrace(
    body: IngestBody,
    ctx: IngestContext,
    ids: IngestIds,
    dateCreated: Date
  ) {
    const resolvedEnvironment = resolveEnvironment(body);

    if (ctx.sandbox) {
      const result = await dbInstance.transaction(async (tx) => {
        const [trace] = await tx
          .insert(sandboxTraces)
          .values({
            id: ids.traceId,
            project: ctx.projectId,
            name: body.name,
            metadata: body.metadata,
            environment: resolvedEnvironment,
            durationMs: body.durationMs,
            dateCreated,
            dateExpires: computeExpiry('1d', dateCreated)
          })
          .onConflictDoNothing()
          .returning();

        if (!trace) {
          return null;
        }

        const insertedSpans = await tx
          .insert(sandboxSpans)
          .values(buildSpanValues(body, ids, trace.id, dateCreated, true))
          .onConflictDoNothing()
          .returning();

        return { trace, spans: insertedSpans };
      });

      if (result) {
        await purgeSandboxTraces(ctx.projectId);
      }
      return result;
    }

    const maxRetentionDays =
      ctx.maxRetentionDays !== undefined
        ? ctx.maxRetentionDays
        : ctx.teamId
          ? (await getTeamEntitlements(dbInstance, ctx.teamId)).maxRetentionDays
          : null;
    const retentionPeriod = capRetentionPeriod(
      body.retentionPeriod,
      maxRetentionDays
    );

    return dbInstance.transaction(async (tx) => {
      const [trace] = await tx
        .insert(traces)
        .values({
          id: ids.traceId,
          project: ctx.projectId,
          name: body.name,
          metadata: body.metadata,
          environment: resolvedEnvironment,
          durationMs: body.durationMs,
          retentionPeriod,
          dateCreated,
          dateExpires: computeExpiry(retentionPeriod, dateCreated)
        })
        .onConflictDoNothing()
        .returning();

      if (!trace) {
        return null;
      }

      const insertedSpans = await tx
        .insert(spans)
        .values(buildSpanValues(body, ids, trace.id, dateCreated, true))
        .onConflictDoNothing()
        .returning();

      await recordIssues(
        tx,
        {
          projectId: ctx.projectId,
          kind: 'alert',
          traceId: trace.id,
          environment: trace.environment,
          name: trace.name,
          seenAt: dateCreated
        },
        spanOccurrences(insertedSpans)
      );

      if (ctx.teamId && ctx.usagePeriod) {
        const count = insertedSpans.filter((s) => s.type !== 'group').length;
        await tx
          .insert(usageRecords)
          .values({
            team: ctx.teamId,
            periodStart: ctx.usagePeriod.start,
            periodEnd: ctx.usagePeriod.end,
            spansIngested: count
          })
          .onConflictDoUpdate({
            target: [usageRecords.team, usageRecords.periodStart],
            set: {
              spansIngested: sql`${usageRecords.spansIngested} + ${count}`
            }
          });
      }

      // Written late (backlog or DLQ replay), so its day may already be rolled
      // up. Must come after the trace insert (see markLateWrite).
      if (Date.now() - dateCreated.getTime() >= LATE_WRITE_THRESHOLD_MS) {
        await tx.execute(markLateWrite(ctx.projectId, dateCreated));
      }

      return { trace, spans: insertedSpans };
    });
  }

  return { persistIngestedTrace };
}

export type IngestValidationError = { path: string; message: string };

export type IngestTraceMessage = IngestIds & {
  kind: 'trace';
  dateCreated: Date;
  body: IngestBody;
  ctx: IngestContext;
};

// Enqueued too, to keep synchronous DB writes off the /ingest path.
export type IngestFailureMessage = {
  kind: 'failure';
  projectId: string;
  traceName: string | null;
  errors: IngestValidationError[];
  sandbox: boolean;
  dateExpires: Date;
};

export type IngestQueueMessage = IngestTraceMessage | IngestFailureMessage;

// Revives Dates that JSON.stringify turned into strings.
export function parseIngestQueueMessage(raw: string): IngestQueueMessage {
  const parsed = JSON.parse(raw) as IngestQueueMessage;
  if (parsed.kind === 'trace') {
    parsed.dateCreated = new Date(parsed.dateCreated);
    if (parsed.ctx.usagePeriod) {
      parsed.ctx.usagePeriod = {
        start: new Date(parsed.ctx.usagePeriod.start),
        end: new Date(parsed.ctx.usagePeriod.end)
      };
    }
  } else {
    parsed.dateExpires = new Date(parsed.dateExpires);
  }
  return parsed;
}

export type { IngestBody, IngestContext, IngestIds, IngestSpan };
