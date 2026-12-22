// The trace archive: traces in a record set's scope are copied to S3 when their
// day is rolled up, so record detail outlives trace expiry and reports bind to
// the exact traces behind their rows. Bundles are gzip files with one member
// per trace, so one trace is one S3 range read. Append-only: a re-roll archives
// only new traces, as a new part.

import { randomUUID } from 'node:crypto';
import { gunzipSync, gzipSync } from 'node:zlib';
import {
  GetObjectCommand,
  PutObjectCommand,
  type S3Client
} from '@aws-sdk/client-s3';
import {
  and,
  asc,
  eq,
  gte,
  inArray,
  isNotNull,
  isNull,
  lt,
  or,
  sql
} from 'drizzle-orm';
import type { NodePgQueryResultHKT } from 'drizzle-orm/node-postgres';
import type { PgDatabase } from 'drizzle-orm/pg-core';

import { canonicalJson, sha256 } from './canonical';
import { deleteObjects } from './objects';
import {
  projectSummaryDays,
  recordSets,
  spans,
  traceArchive,
  traceRecords,
  traces
} from './schema';
import {
  expiresAt,
  loadRecordSets,
  projectKeepsRecords,
  RECORD_SET_RETENTIONS,
  retentionInterval,
  scopeCondition,
  type LoadedRecordSet,
  type RecordScopeFilter
} from './records';
import {
  portalSeesTraceData,
  spansForPortal,
  visibleSpanOrders,
  type PortalTraceScope
} from './spanVisibility';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = PgDatabase<NodePgQueryResultHKT, any>;
type S3 = Pick<S3Client, 'send'>;

export type ArchivedSpan = {
  order: number;
  parentOrder: number | null;
  type: string;
  name: string;
  description: string | null;
  input: unknown;
  output: unknown;
  metadata: unknown;
  alerts: unknown;
  durationMs: number | null;
  public: boolean;
};

export type ArchivedTrace = {
  id: string;
  project: string;
  name: string;
  environment: string | null;
  metadata: unknown;
  durationMs: number | null;
  dateCreated: string;
  spans: ArchivedSpan[];
};

export { canonicalJson, sha256 };

// Null when the portal can't see the trace. Reports hash this form, so a client
// can verify every manifest hash against traces they can open.
export function traceForAudience(
  trace: ArchivedTrace,
  portal: PortalTraceScope | null
): ArchivedTrace | null {
  if (portal === null) {
    return trace;
  }
  if (!portalSeesTraceData(portal, trace)) {
    return null;
  }
  const visible = visibleSpanOrders(trace.spans);
  return {
    ...trace,
    spans: spansForPortal(trace.spans.filter((s) => visible.has(s.order)))
  };
}

// TypeScript mirror of scopeCondition.
export function inScope(
  scope: RecordScopeFilter[],
  trace: { name: string; environment: string | null }
): boolean {
  return scope.every((f) => {
    if (f.field === 'environment') {
      return trace.environment === f.value;
    }
    return f.op === 'is'
      ? trace.name === f.value
      : trace.name.toLowerCase().includes(f.value.toLowerCase());
  });
}

// Never archived, or re-rolled since the last archive.
export async function findDaysToArchive(db: Db) {
  const d = projectSummaryDays;
  return db
    .select({
      project: d.project,
      date: sql<string>`to_char(${d.date}, 'YYYY-MM-DD')`,
      dayStart: sql<string>`(${d.date}::timestamp AT TIME ZONE ${d.timezone})`,
      dayEnd: sql<string>`((${d.date} + 1)::timestamp AT TIME ZONE ${d.timezone})`
    })
    .from(d)
    .where(
      and(
        isNotNull(d.dateRolled),
        isNotNull(d.timezone),
        or(isNull(d.archivedAt), lt(d.archivedAt, d.dateRolled)),
        projectKeepsRecords(sql`${d.project}`)
      )
    )
    .orderBy(asc(d.date), asc(d.project));
}

const PART_SIZE = 200;

// Runs outside the roll-up's transaction, so S3 can't hold the day's lock.
export async function archiveDay(
  db: Db,
  s3: S3,
  bucket: string,
  day: { project: string; date: string; dayStart: Date; dayEnd: Date }
): Promise<number> {
  const sets = await loadRecordSets(db, day.project);
  const scopes = sets.map((s) => s.definition.scope);
  if (scopes.length === 0) {
    return 0;
  }
  // Marked archived as of the start, so a later late write re-rolls and
  // re-archives the day. Uses the database's clock (as dateRolled does), as
  // text to the microsecond, since the worker's clock may lag.
  const {
    rows: [{ at }]
  } = await db.execute<{ at: string }>(
    sql`SELECT clock_timestamp()::text AS at`
  );
  const startedAt = new Date(at);
  let archived = 0;
  let after: string | null = null;
  for (;;) {
    const batch = await db
      .select({
        id: traces.id,
        project: traces.project,
        name: traces.name,
        environment: traces.environment,
        metadata: traces.metadata,
        durationMs: traces.durationMs,
        dateCreated: traces.dateCreated
      })
      .from(traces)
      .where(
        and(
          eq(traces.project, day.project),
          gte(traces.dateCreated, day.dayStart),
          lt(traces.dateCreated, day.dayEnd),
          or(...scopes.map((scope) => scopeCondition(scope) ?? sql`true`)),
          // Traces are written whole at ingest and never changed, so an
          // archived copy can't go stale.
          sql`NOT EXISTS (SELECT 1 FROM ${traceArchive} WHERE ${traceArchive.trace} = ${traces.id})`,
          after ? sql`${traces.id} > ${after}` : undefined
        )
      )
      .orderBy(asc(traces.id))
      .limit(PART_SIZE);
    if (batch.length === 0) {
      break;
    }
    after = batch[batch.length - 1].id;
    archived += await archivePart(db, s3, bucket, day, sets, batch, startedAt);
    if (batch.length < PART_SIZE) {
      break;
    }
  }
  await db
    .update(projectSummaryDays)
    .set({ archivedAt: sql`${at}::timestamptz` })
    .where(
      and(
        eq(projectSummaryDays.project, day.project),
        eq(projectSummaryDays.date, day.date)
      )
    );
  return archived;
}

// Deleting this prefix removes a deleted project's archive.
export function archivePrefix(projectId: string): string {
  return `archive/${projectId}/`;
}

async function archivePart(
  db: Db,
  s3: S3,
  bucket: string,
  day: { project: string; date: string },
  sets: LoadedRecordSet[],
  batch: TraceRow[],
  now: Date
): Promise<number> {
  const archived = await withSpans(db, batch);

  const members: Buffer[] = [];
  const rows: (typeof traceArchive.$inferInsert)[] = [];
  const key = `${archivePrefix(day.project)}${day.date}/${now.getTime()}-${randomUUID().slice(0, 8)}.ndjson.gz`;
  let offset = 0;
  for (const trace of archived) {
    const json = canonicalJson(trace);
    const member = gzipSync(`${json}\n`);
    members.push(member);
    // The longest retention of any record set covering it.
    const retention = sets
      .filter((s) => inScope(s.definition.scope, trace))
      .map((s) => s.definition.retention)
      .sort(
        (a, b) =>
          RECORD_SET_RETENTIONS.indexOf(b) - RECORD_SET_RETENTIONS.indexOf(a)
      )[0];
    rows.push({
      trace: trace.id,
      project: trace.project,
      date: day.date,
      name: trace.name,
      environment: trace.environment,
      objectKey: key,
      offset,
      length: member.length,
      sha256: sha256(json),
      dateArchived: now,
      dateExpires: expiresAt(day.date, retention ?? '2y')
    });
    offset += member.length;
  }

  await s3.send(
    new PutObjectCommand({
      Bucket: bucket,
      Key: key,
      Body: Buffer.concat(members),
      ContentType: 'application/gzip',
      StorageClass: 'STANDARD_IA'
    })
  );
  // A trace deleted since it was read is archived already erased, for purge to
  // cut out. Archiving holds no lock a deletion waits on, so this catches one
  // that got in first.
  await db
    .insert(traceArchive)
    .values(
      rows.map((row) => ({
        ...row,
        dateErased: sql`(CASE WHEN EXISTS (
          SELECT 1 FROM ${traces} WHERE ${traces.id} = ${row.trace}
        ) THEN NULL ELSE now() END)`
      }))
    )
    .onConflictDoNothing();
  return rows.length;
}

async function readRange(
  s3: S3,
  bucket: string,
  key: string,
  offset: number,
  length: number
): Promise<Buffer> {
  const result = await s3.send(
    new GetObjectCommand({
      Bucket: bucket,
      Key: key,
      Range: `bytes=${offset}-${offset + length - 1}`
    })
  );
  const bytes = await result.Body!.transformToByteArray();
  return Buffer.from(bytes);
}

function parseMember(member: Buffer): ArchivedTrace {
  return JSON.parse(gunzipSync(member).toString('utf8')) as ArchivedTrace;
}

// Null when not archived, erased, or invisible to the portal.
export async function readArchivedTrace(
  db: Db,
  s3: S3,
  bucket: string,
  input: { project: string; trace: string; portal: PortalTraceScope | null }
): Promise<ArchivedTrace | null> {
  const [row] = await db
    .select()
    .from(traceArchive)
    .where(
      and(
        eq(traceArchive.project, input.project),
        eq(traceArchive.trace, input.trace),
        isNull(traceArchive.dateErased)
      )
    );
  if (!row) {
    return null;
  }
  const trace = parseMember(
    await readRange(s3, bucket, row.objectKey, row.offset, row.length)
  );
  return traceForAudience(trace, input.portal);
}

// Well inside Postgres's statement parameter limit.
const LOOKUP_CHUNK = 5000;

// Reads a bundle at a time rather than one range read per trace, holding one
// bundle in memory. Traces not archived, erased or not visible are left out.
export async function* readArchivedTraces(
  db: Db,
  s3: S3,
  bucket: string,
  input: { project: string; traces: string[]; portal: PortalTraceScope | null }
): AsyncGenerator<ArchivedTrace> {
  const rows: {
    trace: string;
    objectKey: string;
    offset: number;
    length: number;
  }[] = [];
  for (let i = 0; i < input.traces.length; i += LOOKUP_CHUNK) {
    rows.push(
      ...(await db
        .select({
          trace: traceArchive.trace,
          objectKey: traceArchive.objectKey,
          offset: traceArchive.offset,
          length: traceArchive.length
        })
        .from(traceArchive)
        .where(
          and(
            eq(traceArchive.project, input.project),
            isNull(traceArchive.dateErased),
            inArray(traceArchive.trace, input.traces.slice(i, i + LOOKUP_CHUNK))
          )
        ))
    );
  }
  rows.sort((a, b) =>
    a.objectKey !== b.objectKey
      ? a.objectKey < b.objectKey
        ? -1
        : 1
      : a.offset - b.offset
  );
  let key: string | null = null;
  let body: Buffer | null = null;
  for (const row of rows) {
    if (row.objectKey !== key) {
      const result = await s3.send(
        new GetObjectCommand({ Bucket: bucket, Key: row.objectKey })
      );
      body = Buffer.from(await result.Body!.transformToByteArray());
      key = row.objectKey;
    }
    const trace = traceForAudience(
      parseMember(body!.subarray(row.offset, row.offset + row.length)),
      input.portal
    );
    if (trace) {
      yield trace;
    }
  }
}

// --- Purge ---

// Each rewritten bundle goes under a new key with its kept traces re-pointed.
// Stops at `until`.
export async function rewriteErasedBundles(
  db: Db,
  s3: S3,
  bucket: string,
  until?: Date
): Promise<number> {
  const keys = await db
    .selectDistinct({ key: traceArchive.objectKey })
    .from(traceArchive)
    .where(isNotNull(traceArchive.dateErased));
  let rewritten = 0;
  for (const { key } of keys) {
    if (until && new Date() >= until) {
      break;
    }
    const rows = await db
      .select()
      .from(traceArchive)
      .where(eq(traceArchive.objectKey, key))
      .orderBy(asc(traceArchive.offset));
    const kept = rows.filter((r) => r.dateErased === null);
    if (kept.length > 0) {
      const result = await s3.send(
        new GetObjectCommand({ Bucket: bucket, Key: key })
      );
      const body = Buffer.from(await result.Body!.transformToByteArray());
      const newKey = key.replace(/\.ndjson\.gz$/, `-r${Date.now()}.ndjson.gz`);
      const members: Buffer[] = [];
      let offset = 0;
      const moves: { trace: string; offset: number }[] = [];
      for (const row of kept) {
        const member = body.subarray(row.offset, row.offset + row.length);
        members.push(member);
        moves.push({ trace: row.trace, offset });
        offset += member.length;
      }
      await s3.send(
        new PutObjectCommand({
          Bucket: bucket,
          Key: newKey,
          Body: Buffer.concat(members),
          ContentType: 'application/gzip',
          StorageClass: 'STANDARD_IA'
        })
      );
      await db.execute(sql`
        UPDATE ${traceArchive}
        SET ${sql.identifier(traceArchive.objectKey.name)} = ${newKey},
          ${sql.identifier(traceArchive.offset.name)} = moved.offset
        FROM jsonb_to_recordset(${JSON.stringify(moves)}::jsonb)
          AS moved(trace uuid, "offset" bigint)
        WHERE ${traceArchive.trace} = moved.trace
      `);
    }
    // The object before the rows: the rows are how a later run finds it, so a
    // failed delete is retried.
    await deleteBundles(s3, bucket, [key]);
    await db
      .delete(traceArchive)
      .where(
        and(eq(traceArchive.objectKey, key), isNotNull(traceArchive.dateErased))
      );
    rewritten++;
  }
  return rewritten;
}

// Recomputes each archived trace's expiry from the current record sets (longest
// covering retention, or now if none), so shortening a retention or deleting a
// set takes effect.
export async function refreshArchiveExpiry(
  db: Db,
  projectId: string
): Promise<void> {
  const sets = await loadRecordSets(db, projectId);
  const a = traceArchive;
  const columns = { name: a.name, environment: a.environment };
  // GREATEST skips NULLs: NULL only when no set covers the trace.
  const covered =
    sets.length === 0
      ? sql`NULL::timestamptz`
      : sql`GREATEST(${sql.join(
          sets.map(
            (s) =>
              sql`CASE WHEN ${scopeCondition(s.definition.scope, columns) ?? sql`true`} THEN ((${a.date} + ${retentionInterval(s.definition.retention)})::timestamp AT TIME ZONE 'UTC') END`
          ),
          sql`, `
        )})`;
  const until = sql`COALESCE(${covered}, LEAST(${a.dateExpires}, now()))`;
  await db.execute(sql`
    UPDATE ${a}
    SET ${sql.identifier(a.dateExpires.name)} = ${until}
    WHERE ${a.project} = ${projectId}
      AND ${a.dateErased} IS NULL
      AND ${a.dateExpires} IS DISTINCT FROM ${until}
  `);
}

// Projects run in random order so one that runs out of time doesn't leave the
// same projects last every day.
export async function purgeExpiredArchive(
  db: Db,
  now: Date = new Date(),
  until?: Date
): Promise<number> {
  const a = traceArchive;
  const { rows: projects } = await db.execute<{ project: string }>(sql`
    SELECT ${a.project} AS project FROM ${a}
    WHERE ${a.dateErased} IS NULL
    GROUP BY ${a.project}
    ORDER BY random()
  `);
  let expired = 0;
  for (const { project } of projects) {
    if (until && new Date() >= until) {
      break;
    }
    await refreshArchiveExpiry(db, project);
    expired += await expireProjectArchive(db, project, now);
  }
  return expired;
}

async function expireProjectArchive(
  db: Db,
  project: string,
  now: Date
): Promise<number> {
  const a = traceArchive;
  // A trace a record still refers to (e.g. a set narrowed but not re-extracted)
  // is kept as long as that record.
  const r = traceRecords;
  const s = recordSets;
  await db.execute(sql`
    UPDATE ${a}
    SET ${sql.identifier(a.dateExpires.name)} = kept.until
    FROM (
      SELECT ${r.trace} AS trace, max(
        ((${r.date} + ${retentionInterval(s.retention)})::timestamp AT TIME ZONE 'UTC')
      ) AS until
      FROM ${r}
      JOIN ${s} ON ${s.id} = ${r.recordSet} AND ${s.dateDeleted} IS NULL
      WHERE ${r.trace} IN (
        SELECT ${a.trace} FROM ${a}
        WHERE ${a.project} = ${project}
          AND ${a.dateExpires} < ${now} AND ${a.dateErased} IS NULL
      )
      GROUP BY ${r.trace}
    ) kept
    WHERE ${a.trace} = kept.trace AND kept.until > ${a.dateExpires}
  `);
  const expired = await db
    .update(a)
    .set({ dateErased: now })
    .where(
      and(eq(a.project, project), lt(a.dateExpires, now), isNull(a.dateErased))
    )
    .returning({ trace: a.trace });
  return expired.length;
}

// Throws if any delete fails: the rows leading to them are kept, so the next
// run retries.
async function deleteBundles(s3: S3, bucket: string, keys: string[]) {
  const failed = await deleteObjects(s3, bucket, keys);
  if (failed.size > 0) {
    throw new Error(
      `Couldn't delete ${failed.size} archive object(s), e.g. ${[...failed][0]}`
    );
  }
}

// Traces read live, in the form the archive stores and reports hash, so a trace
// hashes the same whether archived or not.
type TraceRow = {
  id: string;
  project: string;
  name: string;
  environment: string | null;
  metadata: unknown;
  durationMs: number | null;
  dateCreated: Date;
};

async function withSpans(db: Db, rows: TraceRow[]): Promise<ArchivedTrace[]> {
  if (rows.length === 0) {
    return [];
  }
  const spanRows = await db
    .select({
      trace: spans.trace,
      order: spans.order,
      parentOrder: spans.parentOrder,
      type: spans.type,
      name: spans.name,
      description: spans.description,
      input: spans.input,
      output: spans.output,
      metadata: spans.metadata,
      alerts: spans.alerts,
      durationMs: spans.durationMs,
      public: spans.public
    })
    .from(spans)
    .where(
      inArray(
        spans.trace,
        rows.map((t) => t.id)
      )
    )
    .orderBy(asc(spans.trace), asc(spans.order));
  const byTrace = new Map<string, ArchivedSpan[]>();
  for (const { trace, ...span } of spanRows) {
    const list = byTrace.get(trace) ?? [];
    list.push(span);
    byTrace.set(trace, list);
  }
  return rows.map((trace) => ({
    id: trace.id,
    project: trace.project,
    name: trace.name,
    environment: trace.environment,
    metadata: trace.metadata ?? null,
    durationMs: trace.durationMs,
    dateCreated: trace.dateCreated.toISOString(),
    spans: byTrace.get(trace.id) ?? []
  }));
}

export async function loadLiveTraces(
  db: Db,
  project: string,
  traceIds: string[]
): Promise<ArchivedTrace[]> {
  if (traceIds.length === 0) {
    return [];
  }
  const found: ArchivedTrace[] = [];
  for (let i = 0; i < traceIds.length; i += 500) {
    const ids = traceIds.slice(i, i + 500);
    const rows = await db
      .select({
        id: traces.id,
        project: traces.project,
        name: traces.name,
        environment: traces.environment,
        metadata: traces.metadata,
        durationMs: traces.durationMs,
        dateCreated: traces.dateCreated
      })
      .from(traces)
      .where(and(eq(traces.project, project), inArray(traces.id, ids)));
    found.push(...(await withSpans(db, rows)));
  }
  return found;
}
