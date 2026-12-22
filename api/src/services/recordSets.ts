import {
  and,
  asc,
  count,
  desc,
  eq,
  gt,
  inArray,
  isNull,
  sql
} from 'drizzle-orm';
import {
  changesExtraction,
  extractRecords,
  markRecordSetChange,
  portalViews,
  projects,
  RECORD_LIMITS,
  recordSetProblems,
  recordSets,
  recordSetVersions,
  reportTemplates,
  reportTemplateVersions,
  sameDefinition,
  scopeCondition,
  spans,
  syncFieldIndexes,
  traces,
  users,
  type ExtractedRecord,
  type RecordSetDefinition
} from 'db';
import type { TemplateDefinition } from 'reports';

import ApiError from '@/ApiError';
import db, { isUniqueViolation } from './database';
import logger from './logger';
import { recordSetTemplateProblems } from './reports';
import { getTrace } from './traces';
import {
  catalogCalculations,
  type CalculationCatalog
} from '@/utils/calculationCatalog';

// Every save is a new version; a save that changes extraction re-extracts the
// set's records over summarise's next runs (markRecordSetChange).

const fullName = sql<
  string | null
>`nullif(trim(concat(${users.firstName}, ' ', ${users.lastName})), '')`;

export async function listRecordSets(projectId: string) {
  const rows = await db
    .select({
      id: recordSets.id,
      name: recordSets.name,
      version: recordSets.currentVersion,
      retention: recordSets.retention,
      definition: recordSetVersions.definition,
      rebuilding: sql<boolean>`${recordSets.rebuildAt} IS NOT NULL`,
      dateCreated: recordSets.dateCreated,
      dateUpdated: recordSets.dateUpdated
    })
    .from(recordSets)
    .innerJoin(
      recordSetVersions,
      and(
        eq(recordSetVersions.recordSet, recordSets.id),
        eq(recordSetVersions.version, recordSets.currentVersion)
      )
    )
    .where(
      and(eq(recordSets.project, projectId), isNull(recordSets.dateDeleted))
    )
    .orderBy(asc(recordSets.dateCreated));
  return rows.map((r) => ({
    ...r,
    definition: r.definition as RecordSetDefinition
  }));
}

export async function getRecordSet(projectId: string, recordSetId: string) {
  const sets = await listRecordSets(projectId);
  const set = sets.find((s) => s.id === recordSetId);
  if (!set) {
    throw new ApiError('NotFound', 'Record set not found');
  }
  const versions = await db
    .select({
      version: recordSetVersions.version,
      dateCreated: recordSetVersions.dateCreated,
      createdByName: fullName
    })
    .from(recordSetVersions)
    .leftJoin(users, eq(users.id, recordSetVersions.createdBy))
    .where(eq(recordSetVersions.recordSet, recordSetId))
    .orderBy(desc(recordSetVersions.version));
  return { ...set, versions };
}

function refuseProblems(definition: RecordSetDefinition) {
  const problems = recordSetProblems(definition);
  if (problems.length > 0) {
    throw new ApiError('BadRequest', problems.join(' '));
  }
}

// So a second save waits for the first's sync rather than building the same
// indexes concurrently.
const indexSyncs = new Map<string, Promise<void>>();

// Index builds on large sets take minutes (built concurrently), too long for a request.
function syncIndexesInBackground(set: {
  id: string;
  definition: RecordSetDefinition;
}) {
  const previous = indexSyncs.get(set.id) ?? Promise.resolve();
  const next = previous
    .then(() => syncFieldIndexes(db, set))
    .catch((err: unknown) => {
      logger.error("Couldn't sync record set indexes", { err, set: set.id });
    })
    .finally(() => {
      if (indexSyncs.get(set.id) === next) {
        indexSyncs.delete(set.id);
      }
    });
  indexSyncs.set(set.id, next);
}

// For scripts that create sets and then close the pool.
export async function indexSyncsSettled(): Promise<void> {
  await Promise.all(indexSyncs.values());
}

// Neither indexing nor re-extraction is worth failing the save over;
// summarise and the next save catch up.
async function afterSave(
  set: { id: string; project: string; definition: RecordSetDefinition },
  reextract: boolean
) {
  syncIndexesInBackground(set);
  if (reextract) {
    await db.execute(markRecordSetChange(set.id));
  }
}

export async function createRecordSet(input: {
  projectId: string;
  userId: string;
  name: string;
  definition: RecordSetDefinition;
}) {
  refuseProblems(input.definition);
  let id: string;
  try {
    id = await db.transaction(async (tx) => {
      await tx.execute(
        sql`select pg_advisory_xact_lock(hashtext(${`record_sets:${input.projectId}`}))`
      );
      const [{ n }] = await tx
        .select({ n: count() })
        .from(recordSets)
        .where(
          and(
            eq(recordSets.project, input.projectId),
            isNull(recordSets.dateDeleted)
          )
        );
      if (n >= RECORD_LIMITS.recordSetsPerProject) {
        throw new ApiError(
          'BadRequest',
          `A project can have at most ${RECORD_LIMITS.recordSetsPerProject} record sets`
        );
      }
      const [created] = await tx
        .insert(recordSets)
        .values({
          project: input.projectId,
          name: input.name,
          retention: input.definition.retention,
          createdBy: input.userId
        })
        .returning({ id: recordSets.id });
      await tx.insert(recordSetVersions).values({
        recordSet: created.id,
        version: 1,
        definition: input.definition,
        createdBy: input.userId
      });
      return created.id;
    });
  } catch (err) {
    if (isUniqueViolation(err)) {
      throw new ApiError(
        'Conflict',
        'A record set with that name already exists'
      );
    }
    throw err;
  }
  await afterSave(
    { id, project: input.projectId, definition: input.definition },
    true
  );
  return getRecordSet(input.projectId, id);
}

// A field can't be removed or change type while a template uses it.
async function fieldsUsedByTemplates(
  projectId: string,
  recordSetId: string
): Promise<Map<string, string[]>> {
  const rows = await db
    .select({
      name: reportTemplates.name,
      definition: reportTemplateVersions.definition
    })
    .from(reportTemplates)
    .innerJoin(
      reportTemplateVersions,
      and(
        eq(reportTemplateVersions.template, reportTemplates.id),
        eq(reportTemplateVersions.version, reportTemplates.currentVersion)
      )
    )
    .where(
      and(
        eq(reportTemplates.project, projectId),
        isNull(reportTemplates.dateDeleted)
      )
    );
  const used = new Map<string, string[]>();
  for (const row of rows) {
    const definition = row.definition as TemplateDefinition;
    for (const r of definition.records ?? []) {
      if (r.view.recordSet !== recordSetId) {
        continue;
      }
      const fields = [
        ...r.view.columns.map((c) => c.field),
        ...r.view.filters.map((f) => f.field),
        ...r.view.sort.map((s) => s.field),
        ...(r.totals ?? [])
      ];
      for (const field of fields) {
        used.set(field, [...new Set([...(used.get(field) ?? []), row.name])]);
      }
    }
  }
  return used;
}

export async function updateRecordSet(input: {
  projectId: string;
  recordSetId: string;
  userId: string;
  name?: string;
  definition?: RecordSetDefinition;
}) {
  const current = await getRecordSet(input.projectId, input.recordSetId);
  const definition = input.definition ?? current.definition;
  refuseProblems(definition);

  if (input.definition) {
    const used = await fieldsUsedByTemplates(
      input.projectId,
      input.recordSetId
    );
    const next = new Map(definition.fields.map((f) => [f.key, f]));
    const blocked: string[] = [];
    for (const field of current.definition.fields) {
      const templates = used.get(field.key);
      if (!templates) {
        continue;
      }
      const after = next.get(field.key);
      if (!after) {
        blocked.push(
          `"${field.key}" can't be removed while ${templates.join(', ')} uses it.`
        );
      } else if (after.type !== field.type) {
        blocked.push(
          `"${field.key}" can't change type while ${templates.join(', ')} uses it.`
        );
      }
    }
    if (blocked.length > 0) {
      throw new ApiError('BadRequest', blocked.join(' '));
    }
    // Also field visibility: a portal template can't keep showing a field
    // that portal may no longer see.
    const problems = await recordSetTemplateProblems(
      input.projectId,
      input.recordSetId,
      definition
    );
    if (problems.length > 0) {
      throw new ApiError('BadRequest', problems.join(' '));
    }
  }

  const changed =
    !!input.definition && !sameDefinition(current.definition, definition);
  try {
    await db.transaction(async (tx) => {
      // Locked, so concurrent saves make consecutive versions.
      const [locked] = await tx
        .select({ version: recordSets.currentVersion })
        .from(recordSets)
        .where(
          and(
            eq(recordSets.id, input.recordSetId),
            isNull(recordSets.dateDeleted)
          )
        )
        .for('update');
      if (!locked) {
        throw new ApiError('NotFound', 'Record set not found');
      }
      const version = locked.version + (changed ? 1 : 0);
      if (changed) {
        await tx.insert(recordSetVersions).values({
          recordSet: input.recordSetId,
          version,
          definition,
          createdBy: input.userId
        });
      }
      await tx
        .update(recordSets)
        .set({
          ...(input.name !== undefined && { name: input.name }),
          currentVersion: version,
          retention: definition.retention,
          dateUpdated: new Date()
        })
        .where(eq(recordSets.id, input.recordSetId));
    });
  } catch (err) {
    if (isUniqueViolation(err)) {
      throw new ApiError(
        'Conflict',
        'A record set with that name already exists'
      );
    }
    throw err;
  }
  if (changed) {
    await afterSave(
      { id: input.recordSetId, project: input.projectId, definition },
      changesExtraction(current.definition, definition)
    );
  }
  return getRecordSet(input.projectId, input.recordSetId);
}

// Records can run to millions, so the set is marked deleted and purge removes
// them in batches (purgeDeletedRecordSets). Refused while a template reads it.
export async function deleteRecordSet(projectId: string, recordSetId: string) {
  await getRecordSet(projectId, recordSetId);
  const used = await fieldsUsedByTemplates(projectId, recordSetId);
  const templates = [...new Set([...used.values()].flat())];
  if (templates.length > 0) {
    throw new ApiError(
      'BadRequest',
      `This record set can't be deleted while ${templates.join(', ')} uses it.`
    );
  }
  await db.transaction(async (tx) => {
    await tx
      .update(recordSets)
      .set({ dateDeleted: new Date() })
      .where(eq(recordSets.id, recordSetId));
    await tx.delete(portalViews).where(eq(portalViews.recordSet, recordSetId));
  });
  // Drops its indexes, after any build still running.
  syncIndexesInBackground({
    id: recordSetId,
    definition: {
      scope: [],
      grain: { kind: 'trace' },
      fields: [],
      retention: '2y'
    }
  });
}

// The latest retained run in scope, for the editor to pick fields from; or
// the given run if still retained and in scope. Null when there's none.
export async function sampleTrace(
  projectId: string,
  scope: RecordSetDefinition['scope'],
  traceId?: string
) {
  const [latest] = await db
    .select({ id: traces.id })
    .from(traces)
    .where(
      and(
        eq(traces.project, projectId),
        gt(traces.dateExpires, sql`now()`),
        scopeCondition(scope),
        traceId === undefined ? undefined : eq(traces.id, traceId)
      )
    )
    .orderBy(desc(traces.dateCreated))
    .limit(1);
  return latest ? await getTrace(projectId, latest.id) : null;
}

const CATALOG_TRACES = 20;

// Only fetches calculations, not every span body.
const calculationSide = (column: typeof spans.input | typeof spans.output) =>
  sql<unknown>`case when jsonb_typeof(${column}->'calculations') = 'array' then ${column} end`;

// So the editor can offer keys the sample run lacks.
export async function calculationCatalog(
  projectId: string,
  scope: RecordSetDefinition['scope'],
  grain: RecordSetDefinition['grain']
): Promise<CalculationCatalog> {
  const recent = await db
    .select({ id: traces.id })
    .from(traces)
    .where(
      and(
        eq(traces.project, projectId),
        gt(traces.dateExpires, sql`now()`),
        scopeCondition(scope)
      )
    )
    .orderBy(desc(traces.dateCreated))
    .limit(CATALOG_TRACES);
  if (recent.length === 0) {
    return { traces: 0, places: [] };
  }
  const ids = recent.map((t) => t.id);
  const rows = await db
    .select({
      trace: spans.trace,
      order: spans.order,
      parentOrder: spans.parentOrder,
      name: spans.name,
      input: calculationSide(spans.input),
      output: calculationSide(spans.output)
    })
    .from(spans)
    .where(inArray(spans.trace, ids));
  const rank = new Map(ids.map((id, i) => [id, i]));
  rows.sort(
    (a, b) => rank.get(a.trace)! - rank.get(b.trace)! || a.order - b.order
  );
  return catalogCalculations(rows, grain, recent.length);
}

const PREVIEW_TRACES = 20;
// One row per item can make dozens of rows per trace, so extraction stops
// once there are this many.
const PREVIEW_ROWS = 100;
const KNOWN_SPAN_DAYS = 7;

// $self is the current child, not a name.
function spanNamesOf(definition: RecordSetDefinition): string[] {
  const names = new Set<string>();
  if (definition.grain.kind === 'child') {
    names.add(definition.grain.groupSpan);
  }
  for (const field of definition.fields) {
    if ('span' in field.source && field.source.span !== '$self') {
      names.add(field.source.span);
    }
  }
  return [...names];
}

// Span names not seen in scope in the last week: probably a typo or rename.
// A warning only, since they may not have been sent yet.
async function unknownSpanNames(
  projectId: string,
  definition: RecordSetDefinition
): Promise<string[]> {
  const names = spanNamesOf(definition);
  if (names.length === 0) {
    return [];
  }
  const seen = await db
    .selectDistinct({ name: spans.name })
    .from(spans)
    .innerJoin(traces, eq(traces.id, spans.trace))
    .where(
      and(
        eq(traces.project, projectId),
        gt(
          traces.dateCreated,
          sql`now() - make_interval(days => ${KNOWN_SPAN_DAYS})`
        ),
        scopeCondition(definition.scope),
        inArray(spans.name, names)
      )
    );
  const found = new Set(seen.map((s) => s.name));
  return names.filter((n) => !found.has(n));
}

// Shows the records an unsaved definition would make and each field's hit
// rate, so a broken source shows before saving.
export async function previewRecordSet(input: {
  projectId: string;
  definition: RecordSetDefinition;
}) {
  refuseProblems(input.definition);
  const [project] = await db
    .select({ timezone: projects.timezone })
    .from(projects)
    .where(eq(projects.id, input.projectId));
  const recent = await db
    .select({ id: traces.id, dateCreated: traces.dateCreated })
    .from(traces)
    .where(
      and(
        eq(traces.project, input.projectId),
        gt(traces.dateExpires, sql`now()`),
        scopeCondition(input.definition.scope)
      )
    )
    .orderBy(desc(traces.dateCreated))
    .limit(PREVIEW_TRACES);
  const unknownSpans = await unknownSpanNames(
    input.projectId,
    input.definition
  );
  if (recent.length === 0) {
    return { traces: 0, records: [], hitRates: [], unknownSpans };
  }
  const set = {
    id: '00000000-0000-0000-0000-000000000000',
    project: input.projectId,
    version: 0,
    definition: input.definition
  };
  const records: ExtractedRecord[] = [];
  let used = 0;
  while (used < recent.length && records.length < PREVIEW_ROWS) {
    // The newest trace first, to learn rows per trace, then enough more to
    // reach PREVIEW_ROWS.
    const take =
      used === 0
        ? 1
        : Math.ceil(
            (PREVIEW_ROWS - records.length) / Math.max(1, records.length / used)
          );
    const chunk = recent.slice(used, used + take);
    used += chunk.length;
    const times = chunk.map((t) => t.dateCreated.getTime());
    for await (const batch of extractRecords(
      db,
      set,
      {
        project: input.projectId,
        date: '1970-01-01',
        from: new Date(Math.min(...times)),
        to: new Date(Math.max(...times) + 1),
        timezone: project.timezone
      },
      { traceIds: chunk.map((t) => t.id) }
    )) {
      records.push(...batch);
    }
  }
  return {
    traces: used,
    records: records.map((r) => ({
      trace: r.trace,
      childOrder: r.childOrder,
      dateCreated: r.dateCreated.toISOString(),
      values: r.values,
      problems: r.problems,
      privateFields: r.privateFields
    })),
    hitRates: input.definition.fields.map((f) => ({
      field: f.key,
      found: records.filter(
        (r) => r.values[f.key] !== null && r.values[f.key] !== undefined
      ).length,
      of: records.length
    })),
    unknownSpans
  };
}
