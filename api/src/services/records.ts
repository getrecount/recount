import { and, desc, eq, isNull, lte, gt, sql } from 'drizzle-orm';
import {
  compileView,
  countRecords,
  countDayTraces,
  dayTraceIds,
  latestDayTraceIds,
  fitViewToScope,
  LOOKBACK_DAYS,
  liveDays,
  liveRecordsFor,
  loadRecordSets,
  onlyChild,
  readArchivedTrace,
  withSpanVisibility,
  readRecordPage,
  recordMatchesFilters,
  reportFiles,
  reportTemplateVersions,
  reportTemplates,
  reports,
  traceRecords,
  viewProblems,
  visibleFields,
  portalTraceCondition,
  type ExtractedRecord,
  type LoadedRecordSet,
  type PortalTraceScope,
  type RecordRow,
  type View,
  type ViewScope
} from 'db';
import type { ExportDefinition, TemplateDefinition } from 'reports';

import ApiError from '@/ApiError';
import db from './database';
import { s3 } from './s3';
import { getTrace } from './traces';

// Records are read through compileView, the same compiler reports and exports
// use, so what's on screen matches what's exported. Days not yet rolled up are
// read live.

// Counting every match on a busy set took seconds. Exports count in full.
export const COUNT_CAP = 1_000;
export const PAGE_LIMIT = 50;
// Past this, live days wait for their roll-up (an hour after each ends).
export const EXPLORER_LIVE_TRACES = 20_000;
export const SAMPLE_TRACES = 25;
export const PENDING_CAP = 1_000;

// How the explorer treats days not rolled up yet:
// - 'all': reads them live (up to EXPLORER_LIVE_TRACES), as portals do.
// - 'none': rolled-up records only, plus a count of runs left out (fast team preview).
// - 'sample': 'none' plus records from the newest SAMPLE_TRACES runs.
export type LiveMode = 'all' | 'none' | 'sample';

// Live records cached per trace: traces are immutable, so a request extracts
// only unseen traces and drops deleted ones. Keyed by set version and live
// days. Bounded by size as well as count, since one set can run to hundreds
// of MB; an entry too big to keep is used for its request only. Reads of an
// entry are serialised, so concurrent requests extract each trace once.
const LIVE_CACHE_SIZE = 8;
const LIVE_CACHE_CHARS = 32 * 1024 * 1024;
const LIVE_CACHE_MS = 5 * 60_000;
const LIVE_EXTRACT_CHUNK = 5_000;
type LiveEntry = {
  byTrace: Map<string, ExtractedRecord[]>;
  // JSON length: a rough memory estimate.
  chars: number;
  // Sliding expiry.
  expires: number;
  turn: Promise<unknown>;
};
type LiveRead = {
  records: ExtractedRecord[];
  // Too many runs to read live, so none were.
  omitted?: boolean;
  counts?: { pending: number; sampled: number };
};

const liveCache = new Map<string, LiveEntry>();

function trimLiveCache(now: number) {
  let chars = 0;
  for (const [key, entry] of liveCache) {
    if (entry.expires <= now || entry.chars > LIVE_CACHE_CHARS) {
      liveCache.delete(key);
    } else {
      chars += entry.chars;
    }
  }
  for (const [key, entry] of liveCache) {
    if (chars <= LIVE_CACHE_CHARS && liveCache.size <= LIVE_CACHE_SIZE) {
      break;
    }
    liveCache.delete(key);
    chars -= entry.chars;
  }
}

async function explorerLiveRecords(
  tx: Parameters<Parameters<typeof db.transaction>[0]>[0],
  set: LoadedRecordSet,
  range: { start: string; end: string } | null
): Promise<LiveRead> {
  const days = await liveDays(tx, set.project, range, LOOKBACK_DAYS);
  const ids = await dayTraceIds(tx, set, days, EXPLORER_LIVE_TRACES);
  if (ids.length > EXPLORER_LIVE_TRACES) {
    return { records: [], omitted: true };
  }
  const key = JSON.stringify([
    set.id,
    set.version,
    days.map((d) => [
      d.date,
      d.from.toISOString(),
      d.to.toISOString(),
      d.timezone
    ])
  ]);
  trimLiveCache(Date.now());
  const entry: LiveEntry = liveCache.get(key) ?? {
    byTrace: new Map(),
    chars: 0,
    expires: 0,
    turn: Promise.resolve()
  };
  liveCache.delete(key);
  liveCache.set(key, entry);
  entry.expires = Date.now() + LIVE_CACHE_MS;
  const read = entry.turn.then(async () => {
    const wanted = new Set(ids);
    for (const [trace, records] of entry.byTrace) {
      if (!wanted.has(trace)) {
        entry.byTrace.delete(trace);
        entry.chars -= JSON.stringify(records).length;
      }
    }
    const missing = ids.filter((id) => !entry.byTrace.has(id));
    for (let i = 0; i < missing.length; i += LIVE_EXTRACT_CHUNK) {
      const chunk = missing.slice(i, i + LIVE_EXTRACT_CHUNK);
      const records = await liveRecordsFor(tx, set, range, LOOKBACK_DAYS, {
        days,
        traceIds: chunk
      });
      // Traces with no records are still marked seen.
      for (const id of chunk) {
        entry.byTrace.set(id, []);
      }
      for (const record of records) {
        entry.byTrace.get(record.trace)?.push(record);
      }
      entry.chars += JSON.stringify(records).length;
    }
    return ids.flatMap((id) => entry.byTrace.get(id) ?? []);
  });
  entry.turn = read.catch(() => {});
  try {
    const records = await read;
    trimLiveCache(Date.now());
    return { records };
  } catch (err) {
    if (liveCache.get(key) === entry) {
      liveCache.delete(key);
    }
    throw err;
  }
}

async function previewLiveRecords(
  tx: Parameters<Parameters<typeof db.transaction>[0]>[0],
  set: LoadedRecordSet,
  range: { start: string; end: string } | null,
  options: { sample: boolean; firstPage: boolean }
): Promise<LiveRead> {
  if (!options.sample && !options.firstPage) {
    return { records: [] };
  }
  const days = await liveDays(tx, set.project, range, LOOKBACK_DAYS);
  const sampled = options.sample
    ? await latestDayTraceIds(tx, set, days, SAMPLE_TRACES)
    : [];
  const records =
    sampled.length > 0
      ? await liveRecordsFor(tx, set, range, LOOKBACK_DAYS, {
          days,
          traceIds: sampled
        })
      : [];
  if (!options.firstPage) {
    return { records };
  }
  // Sampled runs are among those counted, so extend the cap by as many.
  const counted = await countDayTraces(
    tx,
    set,
    days,
    PENDING_CAP + sampled.length
  );
  return {
    records,
    counts: { pending: counted - sampled.length, sampled: sampled.length }
  };
}

function bucket(): string {
  const name = process.env.ASSETS_BUCKET;
  if (!name) {
    throw new Error('ASSETS_BUCKET not set');
  }
  return name;
}

async function recordSetFor(
  projectId: string,
  recordSetId: string
): Promise<LoadedRecordSet> {
  const set = (await loadRecordSets(db, projectId)).find(
    (s) => s.id === recordSetId
  );
  if (!set) {
    throw new ApiError('NotFound', 'Record set not found');
  }
  return set;
}

// A portal only gets a tab for a set it has records in.
export async function listRecordSetsFor(scope: ViewScope) {
  const sets = await loadRecordSets(db, scope.project);
  // An indexed LIMIT 1 per set, in parallel; a grouped query would read them all.
  const has = await Promise.all(
    sets.map(async (set) => {
      if (!scope.portal) {
        return true;
      }
      const [any] = await db
        .select({ one: sql`1` })
        .from(traceRecords)
        .where(
          and(
            eq(traceRecords.project, scope.project),
            eq(traceRecords.recordSet, set.id),
            portalTraceCondition(scope.portal, traceRecords)
          )
        )
        .limit(1);
      return !!any;
    })
  );
  return sets
    .filter((_, i) => has[i])
    .map((set) => ({
      id: set.id,
      name: set.name,
      grain: set.definition.grain,
      fields: visibleFields(set, scope).map((f) => ({
        key: f.key,
        label: f.label,
        description: f.description,
        group: f.group,
        type: f.type,
        sortable: f.type === 'id' || f.sortable === true,
        places: f.places
      }))
    }));
}

export function defaultView(set: LoadedRecordSet, scope: ViewScope): View {
  return {
    recordSet: set.id,
    columns: visibleFields(set, scope)
      .slice(0, 12)
      .map((f) => ({ field: f.key })),
    filters: [],
    sort: [{ field: 'time', dir: 'desc' }]
  };
}

function refuseView(view: View, set: LoadedRecordSet, scope: ViewScope) {
  const problems = viewProblems(view, set, scope);
  if (problems.length > 0) {
    throw new ApiError('BadRequest', problems.join(' '));
  }
}

export async function listRecords(input: {
  scope: ViewScope;
  recordSetId: string;
  view?: View;
  range: { start: string; end: string } | null;
  after?: string | null;
  limit?: number;
  live?: LiveMode;
}) {
  const mode = input.live ?? 'all';
  const firstPage = !input.after;
  const set = await recordSetFor(input.scope.project, input.recordSetId);
  const { view, hidden } = input.view
    ? fitViewToScope(input.view, set, input.scope)
    : { view: defaultView(set, input.scope), hidden: [] };
  refuseView(view, set, input.scope);
  // One snapshot, so a roll-up committing mid-read can't list a day twice.
  const { page, total, liveOmitted, counts } = await db.transaction(
    async (tx) => {
      const live =
        mode === 'all'
          ? await explorerLiveRecords(tx, set, input.range)
          : await previewLiveRecords(tx, set, input.range, {
              sample: mode === 'sample',
              firstPage
            });
      const compiled = compileView(view, set, input.scope, input.range, {
        live: live.records
      });
      let page;
      try {
        page = await readRecordPage(tx, compiled, {
          limit: Math.min(input.limit ?? PAGE_LIMIT, PAGE_LIMIT),
          after: input.after
        });
      } catch (err) {
        if (err instanceof Error && err.message === 'Bad cursor') {
          throw new ApiError(
            'BadRequest',
            'That page link has expired; start again'
          );
        }
        throw err;
      }
      const total = firstPage
        ? await countRecords(tx, compiled, COUNT_CAP)
        : undefined;
      return {
        page,
        total,
        liveOmitted: !!live.omitted,
        counts: live.counts
      };
    },
    { isolationLevel: 'repeatable read', accessMode: 'read only' }
  );
  return {
    view,
    hidden,
    ...(liveOmitted && { liveOmitted }),
    ...(counts && {
      pending: Math.min(counts.pending, PENDING_CAP),
      pendingCapped: counts.pending > PENDING_CAP,
      sampled: counts.sampled
    }),
    rows: page.rows,
    next: page.next,
    // First page only; later pages reuse its count.
    ...(total !== undefined && {
      total: total ?? COUNT_CAP,
      totalCapped: total === null
    })
  };
}

type ReportRef = {
  id: string;
  kind: 'summary' | 'export';
  name: string;
  periodStart: Date;
  periodEnd: Date;
  timezone: string;
  dateCreated: Date;
  dateFiguresChanged: Date | null;
  pdfHash: string | null;
  csvHashes: string[];
};

// Captured when the report was queued (reports.resolvedFilter).
function appliedPortalFilter(report: {
  resolvedFilter: unknown;
}): PortalTraceScope {
  const applied = (
    report.resolvedFilter as { portal?: Partial<PortalTraceScope> } | null
  )?.portal;
  return {
    metadataFilter: applied?.metadataFilter ?? null,
    sharedWorkflows: applied?.sharedWorkflows ?? []
  };
}

// Issued reports and exports whose rows include this record, found from each
// report's stored view rather than a per-row index. A portal's report is
// checked against the record as that portal read it, under the report's
// filter, so a record the portal never saw matches none of its reports.
async function includedIn(
  set: LoadedRecordSet,
  scope: ViewScope,
  record: RecordRow,
  readAs: (scope: ViewScope) => Promise<RecordRow | null>
): Promise<ReportRef[]> {
  const at = new Date(record.dateCreated);
  const candidates = await db
    .select({
      id: reports.id,
      kind: reports.kind,
      name: sql<string>`coalesce(${reportTemplates.name}, ${reports.definition}->>'name', 'Export')`,
      periodStart: reports.periodStart,
      periodEnd: reports.periodEnd,
      timezone: reports.timezone,
      dateCreated: reports.dateCreated,
      dateFiguresChanged: reports.dateFiguresChanged,
      pdfHash: reports.pdfHash,
      exportDefinition: reports.definition,
      templateDefinition: reportTemplateVersions.definition,
      portal: reports.portal,
      resolvedFilter: reports.resolvedFilter
    })
    .from(reports)
    .leftJoin(reportTemplates, eq(reportTemplates.id, reports.template))
    .leftJoin(
      reportTemplateVersions,
      and(
        eq(reportTemplateVersions.template, reports.template),
        eq(reportTemplateVersions.version, reports.templateVersion)
      )
    )
    .where(
      and(
        eq(reports.project, scope.project),
        eq(reports.status, 'complete'),
        isNull(reports.dateDeleted),
        sql`${reports.recordSets} @> ARRAY[${set.id}]::uuid[]`,
        lte(reports.periodStart, at),
        gt(reports.periodEnd, at),
        scope.portal ? eq(reports.portal, scope.portal.id) : undefined
      )
    )
    .orderBy(desc(reports.dateCreated))
    .limit(200);
  // Memoised per portal and filter.
  const reads = new Map<string, Promise<RecordRow | null>>();
  const readFor = (c: (typeof candidates)[number]) => {
    if (c.portal === null) {
      return Promise.resolve(record);
    }
    const portal = { id: c.portal, ...appliedPortalFilter(c) };
    const key = JSON.stringify(portal);
    if (!reads.has(key)) {
      reads.set(key, readAs({ ...scope, portal }));
    }
    return reads.get(key)!;
  };
  const read = await Promise.all(candidates.map(readFor));
  const matches = candidates.filter((c, i) => {
    const seen = read[i];
    if (!seen) {
      return false;
    }
    const views: View[] =
      c.kind === 'export'
        ? [(c.exportDefinition as ExportDefinition).view]
        : ((c.templateDefinition as TemplateDefinition).records ?? []).map(
            (r) => r.view
          );
    return views.some(
      (v) =>
        v.recordSet === set.id && recordMatchesFilters(v.filters, set, seen)
    );
  });
  const files = matches.length
    ? await db
        .select({ report: reportFiles.report, sha256: reportFiles.sha256 })
        .from(reportFiles)
        .where(
          and(
            eq(reportFiles.kind, 'csv'),
            sql`${reportFiles.report} = ANY(${sql.param(matches.map((m) => m.id))}::uuid[])`
          )
        )
    : [];
  // A report that issued no CSV didn't include the record.
  const issuing = matches.filter(
    (m) => m.kind === 'export' || files.some((f) => f.report === m.id)
  );
  return issuing.slice(0, 50).map((m) => ({
    id: m.id,
    kind: m.kind,
    name: m.name,
    periodStart: m.periodStart,
    periodEnd: m.periodEnd,
    timezone: m.timezone,
    dateCreated: m.dateCreated,
    dateFiguresChanged: m.dateFiguresChanged,
    pdfHash: m.pdfHash,
    csvHashes: files.filter((f) => f.report === m.id).map((f) => f.sha256)
  }));
}

// Read from the live tables within retention, then from the trace archive.
export async function getRecord(input: {
  scope: ViewScope;
  recordSetId: string;
  trace: string;
  childOrder: number | null;
}) {
  const set = await recordSetFor(input.scope.project, input.recordSetId);
  const live = await liveRecordsFor(db, set, null, LOOKBACK_DAYS, {
    traceIds: [input.trace]
  });
  // Null when the scope doesn't see it.
  const readAs = async (scope: ViewScope): Promise<RecordRow | null> => {
    const view: View = {
      recordSet: set.id,
      columns: visibleFields(set, scope).map((f) => ({ field: f.key })),
      filters: [{ field: 'trace', op: 'is', value: input.trace }],
      sort: []
    };
    const compiled = onlyChild(
      compileView(view, set, scope, null, { live }),
      input.childOrder
    );
    const [row] = (await readRecordPage(db, compiled, { limit: 1 })).rows;
    return row ?? null;
  };
  const record = await readAs(input.scope);
  if (!record) {
    throw new ApiError('NotFound', 'Record not found');
  }

  const portal = input.scope.portal;
  const liveTrace = await getTrace(
    input.scope.project,
    input.trace,
    false,
    portal
      ? {
          metadataFilter: portal.metadataFilter ?? null,
          sharedWorkflows: [...(portal.sharedWorkflows ?? [])]
        }
      : undefined
  );
  let trace: { source: 'live' | 'archive'; data: unknown } | null = liveTrace
    ? { source: 'live', data: liveTrace }
    : null;
  if (!trace && process.env.ASSETS_BUCKET) {
    const archived = await readArchivedTrace(db, s3, bucket(), {
      project: input.scope.project,
      trace: input.trace,
      portal
    });
    if (archived) {
      trace = {
        source: 'archive',
        data: {
          ...archived,
          spans: withSpanVisibility(archived.spans).map((span) => ({
            ...span,
            id: `${archived.id}-${span.order}`
          }))
        }
      };
    }
  }

  return {
    recordSet: { id: set.id, name: set.name, grain: set.definition.grain },
    fields: visibleFields(set, input.scope).map((f) => ({
      key: f.key,
      label: f.label,
      description: f.description,
      group: f.group,
      type: f.type,
      places: f.places
    })),
    record,
    trace,
    includedIn: await includedIn(set, input.scope, record, readAs)
  };
}
