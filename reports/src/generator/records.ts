// Everything is read inside the report's read-only transaction, so rows,
// totals and files share one consistent view. Files stream to the store,
// hashed on the way, so large exports are never held in memory.

import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { and, between, count, eq, gte, lt, min, sql } from 'drizzle-orm';
import type { S3Client } from '@aws-sdk/client-s3';
import {
  canonicalJson,
  compileView,
  countDayTraces,
  extractionDay,
  extractRecords,
  ingestFailures,
  loadLiveTraces,
  loadRecordSets,
  projectSummaryDays,
  readArchivedTraces,
  RESERVED_FIELD_KEYS,
  sha256,
  streamRecords,
  traceForAudience,
  traceRecords,
  viewProblems,
  visibleFields,
  type ArchivedTrace,
  type Db,
  type ExtractedRecord,
  type FieldType,
  type LoadedRecordSet,
  type RecordRow,
  type View,
  type ViewScope
} from 'db';

import { csvHeader, csvRow, type CsvColumn } from '../engine/csv';
import { type TemplateDefinition } from '../engine/definition';
import {
  describeRecord,
  describeRecordScope,
  methodologyField,
  RecordsAccumulator,
  type DataIntegrityResult,
  type MethodologyResult,
  type RecordsResult,
  type RecordsColumn,
  type ReportFileRef
} from '../engine/records';

import { labelFor, type ReportLabels } from '../engine/compute';
import { ReportCannotGenerate } from './errors';
import type { Store } from './store';
import { dayStart } from './prepare';
import { addDays } from '../engine/periods';

export type IssuedFile = ReportFileRef & { key: string };

// Each attempt writes under its own prefix, so attempts never overwrite each
// other's, and can discard its files if it doesn't complete.
export class IssuedFiles {
  private readonly issued: IssuedFile[] = [];
  private readonly keys: string[] = [];

  constructor(
    private readonly store: Store,
    // reports/<project>/<report>/<attempt>
    private readonly prefix: string
  ) {}

  // In snapshot order: CSVs, then the manifest, then the trace bundle.
  get files(): IssuedFile[] {
    const rank = { csv: 0, manifest: 1, traces: 2 } as const;
    return [...this.issued].sort((a, b) => rank[a.kind] - rank[b.kind]);
  }

  // `write` returns the row count, if meaningful. A failure part-way discards
  // what was sent.
  async stream(
    file: Pick<IssuedFile, 'kind' | 'block'> & {
      name: string;
      contentType: string;
    },
    write: (
      put: (chunk: Buffer) => Promise<void>
    ) => Promise<number | undefined>
  ): Promise<IssuedFile> {
    const key = `${this.prefix}/${file.name}`;
    if (this.keys.includes(key)) {
      throw new Error(`File issued twice: ${file.name}`);
    }
    const upload = this.store.upload(key, file.contentType);
    this.keys.push(key);
    const hash = createHash('sha256');
    let bytes = 0;
    let rows: number | undefined;
    try {
      rows = await write(async (chunk) => {
        hash.update(chunk);
        bytes += chunk.length;
        await upload.write(chunk);
      });
      await upload.finish();
    } catch (err) {
      // Report the original error, not one from aborting.
      await upload.abort().catch(() => undefined);
      throw err;
    }
    const issued: IssuedFile = {
      kind: file.kind,
      block: file.block,
      sha256: hash.digest('hex'),
      bytes,
      ...(rows !== undefined && { rows }),
      key
    };
    this.issued.push(issued);
    return issued;
  }

  async put(
    file: Pick<IssuedFile, 'kind' | 'block' | 'rows'> & {
      name: string;
      contentType: string;
    },
    body: Buffer
  ): Promise<IssuedFile> {
    return this.stream(file, async (put) => {
      await put(body);
      return file.rows;
    });
  }

  async discard(): Promise<void> {
    if (this.keys.length > 0) {
      await this.store.delete(this.keys);
    }
  }
}

export type RecordsContext = {
  db: Db;
  s3: Pick<S3Client, 'send'>;
  bucket: string;
  files: IssuedFiles;
  projectId: string;
  reportId: string;
  scope: ViewScope;
  labels: ReportLabels;
  // Local dates.
  range: { start: string; end: string };
  // Not rolled up yet; read live.
  liveDays: string[];
  timezone: string;
};

const RESERVED_TYPES: Record<string, FieldType> = {
  trace: 'id',
  time: 'datetime',
  date: 'date',
  workflow: 'text',
  environment: 'text',
  status: 'text'
};

// Already leading every CSV (LEADING_HEADERS), so not repeated.
const RESERVED_LABELS: Record<string, string> = {
  trace: 'Trace ID',
  time: 'Time',
  date: 'Local date',
  workflow: 'Workflow',
  environment: 'Environment',
  status: 'Status'
};

export function columnValue(row: RecordRow, field: string): unknown {
  switch (field) {
    case 'trace':
      return row.trace;
    case 'time':
      return row.dateCreated;
    case 'date':
      return row.date;
    case 'workflow':
      return row.name;
    case 'environment':
      return row.environment;
    case 'status':
      return row.status;
    default:
      return row.values[field];
  }
}

export function columnsOf(
  view: View,
  set: Pick<LoadedRecordSet, 'definition'>
): RecordsColumn[] {
  const fields = new Map(set.definition.fields.map((f) => [f.key, f]));
  return view.columns.map((c) => {
    const field = fields.get(c.field);
    return {
      field: c.field,
      label: c.label ?? field?.label ?? RESERVED_LABELS[c.field] ?? c.field,
      type: field?.type ?? RESERVED_TYPES[c.field] ?? 'text'
    };
  });
}

// A report can't show a field its audience may not see.
function resolveView(
  sets: LoadedRecordSet[],
  view: View,
  scope: ViewScope,
  what: string
): LoadedRecordSet {
  const set = sets.find((s) => s.id === view.recordSet);
  if (!set) {
    throw new ReportCannotGenerate(
      `${what} reads a record set that no longer exists.`
    );
  }
  const problems = viewProblems(view, set, scope);
  if (problems.length > 0) {
    throw new ReportCannotGenerate(`${what}: ${problems.join(' ')}`);
  }
  return set;
}

// Read once per record set, however many records use it.
const liveBySet = new WeakMap<
  RecordsContext,
  Map<string, Promise<ExtractedRecord[]>>
>();

function liveRowsOnce(
  ctx: RecordsContext,
  set: LoadedRecordSet
): Promise<ExtractedRecord[]> {
  let sets = liveBySet.get(ctx);
  if (!sets) {
    sets = new Map();
    liveBySet.set(ctx, sets);
  }
  if (!sets.has(set.id)) {
    sets.set(set.id, liveRows(ctx, set));
  }
  return sets.get(set.id)!;
}

// Live records are held in memory and passed as one query parameter, so past
// this the report is refused. Traces are counted first, which refuses most
// such reports before reading any.
export const MAX_LIVE_RECORDS = 200_000;
export const MAX_LIVE_RECORD_TRACES = 100_000;

// Leaves out any overlap the previous day was rolled up with, so no trace is
// read both stored and live.
async function liveRows(
  ctx: RecordsContext,
  set: LoadedRecordSet
): Promise<ExtractedRecord[]> {
  const days = [];
  for (const date of ctx.liveDays) {
    days.push(
      await extractionDay(ctx.db, {
        project: ctx.projectId,
        date,
        dayStart: dayStart(date, ctx.timezone),
        dayEnd: dayStart(addDays(date, 1), ctx.timezone),
        timezone: ctx.timezone
      })
    );
  }
  const tooMany = (what: string) =>
    new ReportCannotGenerate(
      `The days not summarised yet hold more than ${what} for ${set.name}. Narrow the dates, or try again once those days are summarised.`
    );
  if (
    (await countDayTraces(ctx.db, set, days, MAX_LIVE_RECORD_TRACES)) >
    MAX_LIVE_RECORD_TRACES
  ) {
    throw tooMany(`${MAX_LIVE_RECORD_TRACES.toLocaleString('en')} runs`);
  }
  const rows: ExtractedRecord[] = [];
  for (const day of days) {
    for await (const batch of extractRecords(ctx.db, set, day)) {
      rows.push(...batch);
      if (rows.length > MAX_LIVE_RECORDS) {
        throw tooMany(`${MAX_LIVE_RECORDS.toLocaleString('en')} records`);
      }
    }
  }
  return rows;
}

type ReadView = {
  set: LoadedRecordSet;
  columns: RecordsColumn[];
  accumulator: RecordsAccumulator;
  csv: IssuedFile;
};

// One pass gives the CSV, counts, totals and coverage.
async function readView(
  ctx: RecordsContext,
  sets: LoadedRecordSet[],
  input: {
    view: View;
    what: string;
    block: string | null;
    totals: string[];
    // For data integrity.
    coverage: boolean;
    fileName: string;
    // Checked while streaming rather than counted first, so the common case is
    // one pass.
    limit?: { rows: number; message: string };
    // Reports include every visible field; exports only the columns asked for.
    everyField?: boolean;
  }
): Promise<ReadView> {
  const set = resolveView(sets, input.view, ctx.scope, input.what);
  const columns = columnsOf(input.view, set);
  const byKey = new Map(
    visibleFields(set, ctx.scope).map((f) => [
      f.key,
      { field: f.key, label: f.label, type: f.type }
    ])
  );
  const totals = input.totals.flatMap((key) => {
    const field = byKey.get(key);
    return field && ['number', 'money'].includes(field.type) ? [field] : [];
  });
  const coverage = input.coverage ? [...byKey.values()] : [];
  const accumulator = new RecordsAccumulator(totals, coverage, columnValue);
  const compiled = compileView(input.view, set, ctx.scope, ctx.range, {
    live: ctx.liveDays.length > 0 ? await liveRowsOnce(ctx, set) : []
  });
  const shown = new Set(columns.map((c) => c.field));
  const csvColumns = csvColumnsOf(
    columns,
    input.everyField
      ? [...byKey.values()].filter((f) => !shown.has(f.field))
      : []
  );
  const csv = await ctx.files.stream(
    {
      kind: 'csv',
      block: input.block,
      name: `${input.fileName}.csv`,
      contentType: 'text/csv; charset=utf-8'
    },
    async (put) => {
      await put(Buffer.from(csvHeader(csvColumns), 'utf8'));
      for await (const batch of streamRecords(ctx.db, compiled)) {
        let lines = '';
        for (const row of batch) {
          accumulator.add(row);
          // Thrown inside the upload, which aborts it.
          if (input.limit && accumulator.total > input.limit.rows) {
            throw new ReportCannotGenerate(input.limit.message);
          }
          lines += csvRow(
            row,
            csvColumns,
            labelFor(ctx.labels, 'workflow', row.name),
            columnValue
          );
        }
        await put(Buffer.from(lines, 'utf8'));
      }
      return accumulator.total;
    }
  );
  return { set, columns, accumulator, csv };
}

// View columns that are already leading columns aren't repeated.
export function csvColumnsOf(
  columns: RecordsColumn[],
  others: RecordsColumn[]
): CsvColumn[] {
  return [...columns, ...others]
    .filter(
      (c) => !(RESERVED_FIELD_KEYS as readonly string[]).includes(c.field)
    )
    .map((c) => ({ field: c.field, header: c.label, type: c.type }));
}

const LIVE_CHUNK = 500;

// Issues the manifest (every trace and its hash) and optionally a gzip
// bundle, streamed. Only hashes are kept, so large reports fit in memory.
async function coveredTraces(
  ctx: RecordsContext,
  traceIds: Set<string>,
  includeTraces: boolean
): Promise<{ notArchived: number }> {
  const ids = [...traceIds].sort();
  const portal = ctx.scope.portal;
  const hashes = new Map<string, string>();
  let readLive = 0;

  // Archived traces a bundle at a time, then live ones by ID, so the order is
  // stable.
  async function eachTrace(use?: (json: string) => Promise<void>) {
    const take = async (trace: ArchivedTrace) => {
      const json = canonicalJson(trace);
      hashes.set(trace.id, sha256(json));
      await use?.(json);
    };
    for await (const trace of readArchivedTraces(ctx.db, ctx.s3, ctx.bucket, {
      project: ctx.projectId,
      traces: ids,
      portal
    })) {
      await take(trace);
    }
    const unarchived = ids.filter((id) => !hashes.has(id));
    for (let i = 0; i < unarchived.length; i += LIVE_CHUNK) {
      const chunk = unarchived.slice(i, i + LIVE_CHUNK);
      const live = await loadLiveTraces(ctx.db, ctx.projectId, chunk);
      live.sort((a, b) => (a.id < b.id ? -1 : 1));
      for (const trace of live) {
        const seen = traceForAudience(trace, portal);
        if (seen) {
          await take(seen);
          readLive++;
        }
      }
    }
  }

  if (includeTraces) {
    await ctx.files.stream(
      {
        kind: 'traces',
        block: null,
        name: 'traces.ndjson.gz',
        contentType: 'application/gzip'
      },
      async (put) => {
        await eachTrace((json) => put(gzipSync(`${json}\n`)));
        return hashes.size;
      }
    );
  } else {
    await eachTrace();
  }

  const entries = ids.flatMap((id) => {
    const hash = hashes.get(id);
    return hash ? [{ trace: id, sha256: hash }] : [];
  });
  await ctx.files.put(
    {
      kind: 'manifest',
      block: null,
      rows: entries.length,
      name: 'manifest.json',
      contentType: 'application/json'
    },
    Buffer.from(
      canonicalJson({
        report: ctx.reportId,
        audience: portal ? 'portal' : 'team',
        traces: entries,
        // Expired before being archived: listed without a hash.
        notKept: ids.filter((id) => !hashes.has(id))
      }),
      'utf8'
    )
  );
  return { notArchived: readLive };
}

// So data integrity can say where records start rather than show a low
// figure as if complete.
async function recordsFrom(
  ctx: RecordsContext,
  set: LoadedRecordSet
): Promise<string | null> {
  const [first] = await ctx.db
    .select({
      date: sql<string | null>`to_char(${min(traceRecords.date)}, 'YYYY-MM-DD')`
    })
    .from(traceRecords)
    // Filter on the set alone so min(date) comes from the (record_set, date)
    // index rather than a scan.
    .where(eq(traceRecords.recordSet, set.id));
  const firstDate = first?.date ?? ctx.liveDays[0] ?? null;
  return firstDate && firstDate > ctx.range.start ? firstDate : null;
}

async function periodHealth(ctx: RecordsContext) {
  const d = projectSummaryDays;
  // Project-wide figures, hidden from portals.
  const projectWide = ctx.scope.portal === null;
  const [days] = await ctx.db
    .select({
      updatedLate: sql<number>`count(*) FILTER (WHERE ${d.rollCount} > 1)::int`,
      stillChanging: sql<number>`count(*) FILTER (WHERE ${d.lateWriteAt} IS NOT NULL AND ${d.lateWriteAt} >= ${d.dateRolled})::int`
    })
    .from(d)
    .where(
      and(
        eq(d.project, ctx.projectId),
        between(d.date, ctx.range.start, ctx.range.end)
      )
    );
  const [failures] = projectWide
    ? await ctx.db
        .select({ n: count() })
        .from(ingestFailures)
        .where(
          and(
            eq(ingestFailures.project, ctx.projectId),
            eq(ingestFailures.sandbox, false),
            gte(
              ingestFailures.dateCreated,
              dayStart(ctx.range.start, ctx.timezone)
            ),
            lt(
              ingestFailures.dateCreated,
              dayStart(addDays(ctx.range.end, 1), ctx.timezone)
            )
          )
        )
    : [];
  return {
    daysUpdatedLate: projectWide ? Number(days?.updatedLate ?? 0) : null,
    daysStillChanging: Number(days?.stillChanging ?? 0) + ctx.liveDays.length,
    ingestFailures: projectWide ? Number(failures?.n ?? 0) : null
  };
}

// Every covered run is held in memory for the manifest, so past this the
// report is refused.
export const MAX_REPORT_RECORDS = 500_000;

export async function buildRecords(
  ctx: RecordsContext,
  definition: Pick<TemplateDefinition, 'blocks' | 'records' | 'includeTraces'>,
  maxRows = MAX_REPORT_RECORDS
): Promise<{
  records: RecordsResult[];
  blocks: Record<string, MethodologyResult | DataIntegrityResult>;
}> {
  const reportRecords = definition.records ?? [];
  if (reportRecords.length === 0) {
    return { records: [], blocks: {} };
  }
  const sets = await loadRecordSets(ctx.db, ctx.projectId);
  const records: RecordsResult[] = [];
  const blocks: Record<string, MethodologyResult | DataIntegrityResult> = {};
  const read: ReadView[] = [];
  const traceIds = new Set<string>();
  let remaining = maxRows;
  for (const r of reportRecords) {
    const view = await readView(ctx, sets, {
      view: r.view,
      what: `Records "${r.title}"`,
      block: r.id,
      limit: {
        rows: remaining,
        message: `This report's records have more than ${maxRows.toLocaleString('en')} rows between them. Narrow the dates or filters and try again.`
      },
      totals: r.totals ?? [],
      coverage: true,
      fileName: r.id,
      everyField: true
    });
    read.push(view);
    remaining -= view.accumulator.total;
    view.accumulator.moveTraceIdsInto(traceIds);
    records.push({
      id: r.id,
      title: r.title,
      recordSet: { id: view.set.id, name: view.set.name },
      total: view.accumulator.total,
      traces: view.accumulator.traces,
      totals: view.accumulator.totals(),
      file: {
        sha256: view.csv.sha256,
        rows: view.accumulator.total,
        bytes: view.csv.bytes
      },
      live: view.accumulator.live
    });
  }

  const covered = await coveredTraces(
    ctx,
    traceIds,
    definition.includeTraces ?? false
  );

  // Per record set, across the records that read it.
  const bySet = new Map<string, ReadView[]>();
  for (const view of read) {
    bySet.set(view.set.id, [...(bySet.get(view.set.id) ?? []), view]);
  }
  for (const block of definition.blocks) {
    if (block.type === 'methodology') {
      blocks[block.id] = {
        id: block.id,
        type: 'methodology',
        ...(block.title !== undefined && { title: block.title }),
        sets: [...bySet.values()].map((views) => {
          const set = views[0].set;
          return {
            id: set.id,
            name: set.name,
            record: describeRecord(set.definition),
            scope: describeRecordScope(set.definition),
            versions: [
              ...new Set(
                views.flatMap((v) => v.accumulator.definitionVersions())
              )
            ].sort((a, b) => a - b),
            fields: visibleFields(set, ctx.scope).map(methodologyField)
          };
        })
      };
    }
    if (block.type === 'data_integrity') {
      const health = await periodHealth(ctx);
      blocks[block.id] = {
        id: block.id,
        type: 'data_integrity',
        ...(block.title !== undefined && { title: block.title }),
        sets: await Promise.all(
          [...bySet.values()].map(async (views) => {
            // Others over the same set with narrower filters don't add records.
            const widest = views.reduce((a, b) =>
              b.accumulator.total > a.accumulator.total ? b : a
            );
            return {
              id: widest.set.id,
              name: widest.set.name,
              ...widest.accumulator.integrity(),
              recordsFrom: await recordsFrom(ctx, widest.set)
            };
          })
        ),
        ...health,
        notArchived: covered.notArchived
      };
    }
  }
  return { records, blocks };
}

export async function buildExport(
  ctx: RecordsContext,
  input: { view: View; name?: string; maxRows?: number }
): Promise<{
  summary: {
    recordSet: { id: string; name: string };
    columns: RecordsColumn[];
    total: number;
    traces: number;
    versions: number[];
    live: boolean;
  };
}> {
  const sets = await loadRecordSets(ctx.db, ctx.projectId);
  const view = await readView(ctx, sets, {
    view: input.view,
    what: 'This export',
    block: null,
    totals: [],
    coverage: false,
    fileName: 'export',
    ...(input.maxRows !== undefined && {
      limit: {
        rows: input.maxRows,
        message: `This export has more than ${input.maxRows.toLocaleString('en')} rows. Narrow the dates or filters and export again.`
      }
    })
  });
  await coveredTraces(ctx, view.accumulator.traceIds, false);
  return {
    summary: {
      recordSet: { id: view.set.id, name: view.set.name },
      columns: view.columns,
      total: view.accumulator.total,
      traces: view.accumulator.traces,
      versions: view.accumulator.definitionVersions(),
      live: view.accumulator.live
    }
  };
}
