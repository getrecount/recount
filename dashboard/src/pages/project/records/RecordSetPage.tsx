import { useMemo, useState } from 'react';
import { useAuth } from '@/auth';
import { useNavigate, useParams } from '@tanstack/react-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  Braces,
  History,
  Info,
  MoreHorizontal,
  MousePointerClick,
  RefreshCw,
  Rows3,
  Trash2
} from 'lucide-react';

import Button from '@/components/Button';
import DeleteModal from '@/components/DeleteModal';
import ErrorMessage from '@/components/ErrorMessage';
import Modal from '@/components/Modal';
import PageHeader, {
  PageBody,
  PageHeaderButton
} from '@/components/PageHeader';
import Popover, { MenuItem } from '@/components/Popover';
import Skeleton from '@/components/Skeleton';
import { ApiError } from '@/api/client';
import { queryKeys } from '@/api/queryKeys';
import {
  calculationCatalog,
  createRecordSet,
  deleteRecordSet,
  getRecordSet,
  previewRecordSet,
  sampleTrace,
  updateRecordSet
} from '@/api/records';
import { getReportPortals } from '@/api/reports';
import { useTeam } from '@/contexts/TeamContext';
import ColumnList from '@/components/records/ColumnList';
import DefinitionJsonModal from '@/components/records/DefinitionJsonModal';
import RecordSetSource from '@/components/records/RecordSetSource';
import TracePicker, {
  type PickerFocus
} from '@/components/records/TracePicker';
import { useDebouncedValue } from '@/hooks/useDebouncedValue';
import {
  useProject,
  useProjectDays,
  useTraceEnvironments,
  useTraceGroups
} from '@/hooks/useTraceData';
import { formatRelativeTime } from '@/utils/format';
import {
  changesExtraction,
  inPlaceOrder,
  sameForEachItem
} from '@/utils/recordFields';
import {
  formatInstant,
  formatRecordValue,
  isNumericType
} from '@/utils/recordFormat';
import type {
  RecordSetDefinition,
  RecordSetPreview,
  TrackedField
} from '@/types/record';
import type { TraceDetail } from '@/types/trace';

// A scope sentence, the latest trace beside its columns (click a value to add
// a column), and a live preview of unsaved rows so a broken column shows early.

// Unscoped, so fields are picked from the project's latest trace of any workflow.
const NEW_DEFINITION: RecordSetDefinition = {
  scope: [],
  grain: { kind: 'trace' },
  fields: [
    {
      key: 'trace_id',
      label: 'Trace ID',
      description: '',
      group: 'input',
      type: 'id',
      source: { kind: 'builtin', field: 'trace_id' }
    }
  ],
  retention: '2y'
};

const SAMPLE_ROWS = 8;

// With a row per item, a column that repeats across a trace's rows is shaded.
function Preview({
  preview,
  definition,
  sample,
  timezone
}: {
  preview: RecordSetPreview;
  definition: RecordSetDefinition;
  sample: TraceDetail | null;
  timezone?: string;
}) {
  if (preview.traces === 0) {
    return (
      <p className="px-5 py-8 text-center text-sm text-text-muted">
        No recent traces match the workflow chosen above.
      </p>
    );
  }
  const { grain } = definition;
  const fields = inPlaceOrder(definition.fields, grain, sample);
  const repeats = new Set(
    fields.filter((f) => sameForEachItem(f, grain, sample)).map((f) => f.key)
  );
  return (
    <div className="overflow-x-auto">
      <table className="w-full">
        <thead className="border-b border-border bg-bg-elevated/40">
          <tr>
            {fields.map((f) => (
              <th
                key={f.key}
                className={`whitespace-nowrap px-4 py-2.5 text-xs font-medium text-text-muted ${isNumericType(f.type) ? 'text-right' : 'text-left'} ${repeats.has(f.key) ? 'bg-bg-elevated/60' : ''}`}
              >
                {f.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {preview.records.slice(0, SAMPLE_ROWS).map((record) => (
            <tr
              key={`${record.trace}-${record.childOrder ?? ''}`}
              className="border-b border-border/70 last:border-0"
            >
              {fields.map((f) => {
                const problem = record.problems?.[f.key];
                return (
                  <td
                    key={f.key}
                    className={`whitespace-nowrap px-4 py-2.5 text-sm ${problem ? 'text-warning' : repeats.has(f.key) ? 'bg-bg-elevated/40 text-text-muted' : 'text-text-primary'} ${isNumericType(f.type) ? 'text-right tabular-nums' : ''} ${f.type === 'id' ? 'font-mono text-xs' : ''}`}
                    title={
                      problem
                        ? `Problem: ${problem.replace(/_/g, ' ')}`
                        : undefined
                    }
                  >
                    {formatRecordValue(
                      record.values[f.key],
                      f.type,
                      timezone,
                      f.places
                    )}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export default function RecordSetPage() {
  const { teamId, projectSlug, recordSetId } = useParams({
    strict: false
  }) as { teamId: string; projectSlug: string; recordSetId: string };
  const isNew = recordSetId === 'new';
  const { myRole } = useTeam();
  const canManage = myRole === 'owner' || myRole === 'admin';
  const { getToken } = useAuth();
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  async function token() {
    const t = await getToken();
    if (!t) {
      throw new Error('Not authenticated');
    }
    return t;
  }

  const setQuery = useQuery({
    queryKey: queryKeys.recordSet(teamId, projectSlug, recordSetId),
    queryFn: async ({ signal }) =>
      getRecordSet(await token(), teamId, projectSlug, recordSetId, signal),
    enabled: !isNew
  });
  const set = setQuery.data;

  // Keyed to the saved version, so a save resets the draft.
  const base = set ? `${set.id}:${set.version}:${set.name}` : 'new';
  const [edits, setEdits] = useState<{
    base: string;
    name: string;
    definition: RecordSetDefinition;
  } | null>(null);
  const draft =
    edits?.base === base
      ? edits
      : {
          base,
          name: set?.name ?? '',
          definition: set?.definition ?? NEW_DEFINITION
        };
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [dialog, setDialog] = useState<'json' | 'versions' | 'delete' | null>(
    null
  );
  const [openColumn, setOpenColumn] = useState<string | null>(null);
  const [hoveredColumn, setHoveredColumn] = useState<string | null>(null);

  // The scope's latest run, debounced and only once a saved set has loaded so
  // its first run is from its own scope. Or a run that has a key the latest
  // lacks, while the scope is unchanged.
  const scopeToSample = useDebouncedValue(
    isNew || set ? draft.definition.scope : null,
    500
  );
  const [shown, setShown] = useState<{
    scope: string;
    trace: string;
    focus: PickerFocus;
  } | null>(null);
  const example =
    shown && shown.scope === JSON.stringify(scopeToSample) ? shown : null;
  const sampleQuery = useQuery({
    queryKey: queryKeys.recordSetSample(
      teamId,
      projectSlug,
      scopeToSample ?? [],
      example?.trace ?? null
    ),
    queryFn: async ({ signal }) =>
      sampleTrace(
        await token(),
        teamId,
        projectSlug,
        scopeToSample!,
        signal,
        example?.trace
      ),
    enabled: !!scopeToSample,
    placeholderData: (previous) => previous,
    staleTime: 60_000
  });
  // Refetched: the cached one may be stale.
  function showLatest() {
    setShown(null);
    void queryClient.invalidateQueries({
      queryKey: queryKeys.recordSetSample(
        teamId,
        projectSlug,
        scopeToSample ?? [],
        null
      )
    });
  }
  // Keys from the scope's latest runs, so one the sample lacks can still be found.
  const grain = draft.definition.grain;
  const catalogInput = useMemo(
    () => (scopeToSample ? { scope: scopeToSample, grain } : null),
    [scopeToSample, grain]
  );
  const catalogQuery = useQuery({
    queryKey: queryKeys.recordSetCalculations(
      teamId,
      projectSlug,
      catalogInput ?? {}
    ),
    // Places are named per grain ('$self' or not), so each result carries its grain.
    queryFn: async ({ signal }) => ({
      grain: catalogInput!.grain,
      catalog: await calculationCatalog(
        await token(),
        teamId,
        projectSlug,
        catalogInput!,
        signal
      )
    }),
    enabled: !!catalogInput,
    // Not across grains, which would put keys where they aren't read from.
    placeholderData: (previous) =>
      previous && JSON.stringify(previous.grain) === JSON.stringify(grain)
        ? previous
        : undefined,
    staleTime: 60_000
  });
  const catalog = catalogQuery.data?.catalog ?? null;
  const portalsQuery = useQuery({
    queryKey: queryKeys.reportPortals(teamId, projectSlug),
    queryFn: async ({ signal }) =>
      getReportPortals(await token(), teamId, projectSlug, signal)
  });
  const projectQuery = useProject();
  const timezone = projectQuery.data?.timezone;
  const days = useProjectDays({ days: 30 });
  const groupsQuery = useTraceGroups(
    { from: days.from, to: days.to, timezone: days.timezone },
    days.ready
  );
  const environmentsQuery = useTraceEnvironments();
  const workflows = useMemo(() => {
    const runs = new Map<string, number>();
    for (const g of groupsQuery.data ?? []) {
      runs.set(g.name, (runs.get(g.name) ?? 0) + g.total);
    }
    return [...runs]
      .map(([name, total]) => ({ name, runs: total }))
      .sort((a, b) => b.runs - a.runs);
  }, [groupsQuery.data]);

  // Debounced, and only once a saved set has loaded. Each result carries its
  // definition, so a stale one shown while the next loads still lines up.
  const previewed = useDebouncedValue(
    isNew || set ? draft.definition : null,
    800
  );
  const previewQuery = useQuery({
    queryKey: queryKeys.recordSetPreview(teamId, projectSlug, previewed ?? {}),
    queryFn: async ({ signal }) => ({
      definition: previewed!,
      result: await previewRecordSet(
        await token(),
        teamId,
        projectSlug,
        previewed!,
        signal
      )
    }),
    enabled: !!previewed && previewed.fields.length > 0,
    placeholderData: (previous) => previous,
    retry: false,
    staleTime: 60_000
  });
  const coverage = useMemo(
    () =>
      new Map(
        (previewQuery.data?.result.hitRates ?? []).map((r) => [
          r.field,
          { found: r.found, of: r.of }
        ])
      ),
    [previewQuery.data]
  );

  const definitionChanged =
    !!set &&
    JSON.stringify(draft.definition) !== JSON.stringify(set.definition);
  const dirty =
    isNew || (!!set && (draft.name !== set.name || definitionChanged));
  const rebuildsOnSave =
    !!set && changesExtraction(set.definition, draft.definition);

  function edit(
    next: Partial<{ name: string; definition: RecordSetDefinition }>
  ) {
    setEdits({ ...draft, ...next, base });
    setSaved(false);
  }

  function messageOf(err: unknown, fallback: string) {
    return err instanceof ApiError ? err.message : fallback;
  }

  function viewRecords(id?: string) {
    navigate({
      to: '/$teamId/$projectSlug/records',
      params: { teamId, projectSlug },
      search: id ? { set: id } : {}
    });
  }

  async function handleSave() {
    setSaving(true);
    setError(null);
    try {
      const input = { name: draft.name.trim(), definition: draft.definition };
      const result = isNew
        ? await createRecordSet(await token(), teamId, projectSlug, input)
        : await updateRecordSet(
            await token(),
            teamId,
            projectSlug,
            recordSetId,
            input
          );
      queryClient.setQueryData(
        queryKeys.recordSet(teamId, projectSlug, result.id),
        result
      );
      await queryClient.invalidateQueries({
        queryKey: queryKeys.recordSets(teamId, projectSlug)
      });
      setEdits(null);
      setSaved(true);
      if (isNew) {
        navigate({
          to: '/$teamId/$projectSlug/records/sets/$recordSetId',
          params: { teamId, projectSlug, recordSetId: result.id },
          replace: true
        });
      }
    } catch (err) {
      setError(
        messageOf(err, "Couldn't save the record set. Please try again.")
      );
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete() {
    await deleteRecordSet(await token(), teamId, projectSlug, recordSetId);
    await queryClient.invalidateQueries({
      queryKey: queryKeys.recordSets(teamId, projectSlug)
    });
    viewRecords();
  }

  const canSave = dirty && !!draft.name.trim();
  const heading = isNew
    ? 'New record set'
    : draft.name.trim() || set?.name || 'Record set';
  const header = (
    <PageHeader
      breadcrumbs={[
        { label: 'Records', onClick: () => viewRecords(set?.id) },
        { label: heading }
      ]}
      title={heading}
      badges={
        set && (
          <>
            <span className="rounded-control border border-border px-2 py-0.5 text-xs text-text-muted">
              Version {set.version}
            </span>
            {set.rebuilding && (
              <Popover
                width="w-80"
                trigger={({ open, toggle }) => (
                  <button
                    type="button"
                    onClick={toggle}
                    aria-expanded={open}
                    className="inline-flex items-center gap-1.5 rounded-control bg-info-muted px-2 py-0.5 text-xs text-info"
                  >
                    <RefreshCw size={11} className="animate-spin" />
                    Updating past records
                    <Info size={11} />
                  </button>
                )}
              >
                {() => (
                  <div className="space-y-2 p-3 text-sm text-text-secondary">
                    <p>
                      Past records are updated to match this version in the
                      background. It starts within the hour, and a large record
                      set can take a few hours.
                    </p>
                    <p>
                      Records from today already match. Older ones show their
                      previous values until they&apos;re updated.
                    </p>
                  </div>
                )}
              </Popover>
            )}
            {dirty && (
              <span className="rounded-control bg-warning-muted px-2 py-0.5 text-xs text-warning">
                Unsaved changes
              </span>
            )}
            {saved && !dirty && (
              <span className="rounded-control bg-success-muted px-2 py-0.5 text-xs text-success">
                Saved
              </span>
            )}
          </>
        )
      }
      subtitle={
        isNew
          ? 'Choose a workflow, then click values in its latest trace to add columns.'
          : !canManage
            ? 'Only owners and admins can change record sets.'
            : rebuildsOnSave
              ? 'Saving updates past records to match, over the next few hours.'
              : undefined
      }
      actions={
        <>
          {set && (
            <PageHeaderButton onClick={() => viewRecords(set.id)}>
              <Rows3 size={13} />
              View records
            </PageHeaderButton>
          )}
          <Popover
            align="right"
            width="w-60"
            trigger={({ open, toggle }) => (
              <PageHeaderButton
                aria-label="More"
                aria-expanded={open}
                onClick={toggle}
                iconOnly
              >
                <MoreHorizontal size={15} />
              </PageHeaderButton>
            )}
          >
            {(close) => (
              <div className="p-1.5">
                <MenuItem
                  icon={<Braces size={14} />}
                  onClick={() => {
                    close();
                    setDialog('json');
                  }}
                >
                  Edit as JSON
                </MenuItem>
                {set && (
                  <MenuItem
                    icon={<History size={14} />}
                    onClick={() => {
                      close();
                      setDialog('versions');
                    }}
                  >
                    Version history
                  </MenuItem>
                )}
                {set && canManage && (
                  <div className="mt-1 border-t border-border pt-1">
                    <MenuItem
                      danger
                      icon={<Trash2 size={14} />}
                      onClick={() => {
                        close();
                        setDialog('delete');
                      }}
                    >
                      Delete record set
                    </MenuItem>
                  </div>
                )}
              </div>
            )}
          </Popover>
          {canManage && (
            <Button
              size="sm"
              className="disabled:opacity-40"
              onClick={() => handleSave()}
              loading={saving}
              disabled={!canSave}
              title={
                !draft.name.trim() ? 'Give the record set a name' : undefined
              }
            >
              {isNew ? 'Create record set' : 'Save changes'}
            </Button>
          )}
        </>
      }
    />
  );

  if (!isNew && setQuery.isPending) {
    return (
      <>
        {header}
        <PageBody>
          <Skeleton className="h-36 w-full" />
          <Skeleton className="h-96 w-full" />
        </PageBody>
      </>
    );
  }
  if (!isNew && setQuery.isError) {
    return (
      <>
        {header}
        <PageBody>
          <ErrorMessage
            message={
              setQuery.error instanceof ApiError &&
              setQuery.error.status === 404
                ? 'This record set could not be found.'
                : "This record set couldn't be loaded."
            }
            variant="banner"
          />
        </PageBody>
      </>
    );
  }

  const sample = sampleQuery.data ?? null;
  const fields = inPlaceOrder(
    draft.definition.fields,
    draft.definition.grain,
    sample
  );
  const setFields = (next: TrackedField[]) =>
    edit({
      definition: {
        ...draft.definition,
        fields: inPlaceOrder(next, draft.definition.grain, sample)
      }
    });
  const columnByKey = (key: string | null) =>
    key ? (fields.find((f) => f.key === key) ?? null) : null;
  const focus =
    example && sampleQuery.data?.id === example.trace ? example.focus : null;
  const unknownSpans = previewQuery.data?.result.unknownSpans ?? [];
  return (
    <>
      {header}
      <PageBody>
        {error && <ErrorMessage message={error} variant="banner" />}

        <RecordSetSource
          name={draft.name}
          onNameChange={(name) => edit({ name })}
          definition={draft.definition}
          onChange={(definition) => edit({ definition })}
          sample={sample}
          workflows={workflows}
          environments={environmentsQuery.data ?? []}
        />

        <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(20rem,26rem)]">
          <section className="min-w-0 rounded-surface border border-border bg-bg-surface">
            <div className="flex items-center justify-between gap-3 border-b border-border px-5 py-3.5">
              <div className="flex min-w-0 items-center gap-3">
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-control bg-bg-elevated text-text-secondary">
                  <MousePointerClick size={15} />
                </span>
                <div className="min-w-0">
                  <h2 className="text-sm font-semibold text-text-primary">
                    {focus ? 'A trace that has it' : 'Latest trace'}
                    {sampleQuery.data && (
                      <span className="ml-2 text-xs font-normal text-text-muted">
                        {formatInstant(sampleQuery.data.dateCreated, timezone)}
                      </span>
                    )}
                  </h2>
                  <p className="truncate text-xs text-text-muted">
                    Click a value to add it as a column. Shift-click to pick
                    several.
                  </p>
                </div>
              </div>
              <div className="flex shrink-0 items-center gap-1">
                {example && (
                  <button
                    type="button"
                    onClick={showLatest}
                    className="rounded-control border border-border px-2.5 py-1 text-xs text-text-secondary transition-colors hover:bg-bg-elevated hover:text-text-primary"
                  >
                    Back to the latest trace
                  </button>
                )}
                <button
                  type="button"
                  aria-label="Load the latest trace"
                  title="Load the latest trace"
                  onClick={() => {
                    showLatest();
                    catalogQuery.refetch();
                  }}
                  className="rounded-control p-1.5 text-text-muted transition-colors hover:bg-bg-elevated hover:text-text-primary"
                >
                  <RefreshCw
                    size={14}
                    className={sampleQuery.isFetching ? 'animate-spin' : ''}
                  />
                </button>
              </div>
            </div>
            <div className="p-3">
              {sampleQuery.isError ? (
                <ErrorMessage message="The latest trace couldn't be loaded." />
              ) : sampleQuery.isPending ? (
                <div className="space-y-3">
                  <Skeleton className="h-32 w-full" />
                  <Skeleton className="h-48 w-full" />
                </div>
              ) : sampleQuery.data ? (
                <TracePicker
                  // Remount to start at the item with the key, once it's loaded.
                  key={`${sampleQuery.data.id}:${focus ? JSON.stringify(focus) : ''}`}
                  trace={sampleQuery.data}
                  grain={draft.definition.grain}
                  fields={fields}
                  catalog={catalog}
                  focus={focus}
                  highlight={columnByKey(hoveredColumn ?? openColumn)}
                  reveal={columnByKey(openColumn)}
                  onShowExample={({ trace, ...focus }) =>
                    setShown({
                      scope: JSON.stringify(scopeToSample),
                      trace,
                      focus
                    })
                  }
                  onPick={(field: TrackedField) => {
                    setFields([...fields, field]);
                    setOpenColumn(field.key);
                  }}
                  onPickMany={(picked) => setFields([...fields, ...picked])}
                />
              ) : example ? (
                <div className="px-2 py-10 text-center text-sm text-text-muted">
                  <p>That trace is no longer kept.</p>
                  <button
                    type="button"
                    onClick={showLatest}
                    className="mt-2 text-text-primary underline"
                  >
                    Back to the latest trace
                  </button>
                </div>
              ) : (
                <p className="px-2 py-10 text-center text-sm text-text-muted">
                  No recent trace matches. Choose another workflow or
                  environment above.
                </p>
              )}
            </div>
          </section>

          <div className="lg:sticky lg:top-36 lg:flex lg:max-h-[calc(100vh-12rem)] lg:flex-col">
            <ColumnList
              fields={fields}
              savedKeys={set?.definition.fields.map((f) => f.key) ?? []}
              portals={portalsQuery.data ?? []}
              coverage={coverage}
              grain={draft.definition.grain}
              sample={sample}
              open={openColumn}
              onOpenChange={setOpenColumn}
              onHover={setHoveredColumn}
              onChange={setFields}
            />
          </div>
        </div>

        {previewed && previewed.fields.length > 0 && (
          <section className="overflow-hidden rounded-surface border border-border bg-bg-surface">
            <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 border-b border-border px-5 py-3.5">
              <h2 className="text-sm font-semibold text-text-primary">
                Preview
              </h2>
              <p className="text-xs text-text-muted">
                {previewQuery.data && previewQuery.data.result.traces > 0
                  ? `The first of ${previewQuery.data.result.records.length.toLocaleString('en')} ${previewQuery.data.result.records.length === 1 ? 'row' : 'rows'} from the latest ${previewQuery.data.result.traces} ${previewQuery.data.result.traces === 1 ? 'trace' : 'traces'}`
                  : 'The rows these columns make from the latest traces'}
              </p>
            </div>
            {unknownSpans.length > 0 && (
              <p className="flex items-start gap-2 border-b border-border bg-warning-muted px-5 py-2.5 text-sm text-warning">
                <AlertTriangle size={15} className="mt-0.5 shrink-0" />
                <span>
                  No trace in the last week had{' '}
                  {unknownSpans.map((s) => `"${s}"`).join(', ')}. Check the step
                  names, unless they haven&apos;t been sent yet.
                </span>
              </p>
            )}
            {previewQuery.isError ? (
              <div className="p-4">
                <ErrorMessage
                  message={messageOf(
                    previewQuery.error,
                    "Couldn't preview. Please try again."
                  )}
                />
              </div>
            ) : !previewQuery.data ? (
              <div className="space-y-2 p-4">
                <Skeleton className="h-8 w-full" />
                <Skeleton className="h-8 w-full" />
                <Skeleton className="h-8 w-full" />
              </div>
            ) : (
              <Preview
                preview={previewQuery.data.result}
                definition={previewQuery.data.definition}
                sample={sample}
                timezone={timezone}
              />
            )}
          </section>
        )}
      </PageBody>

      {dialog === 'json' && (
        <DefinitionJsonModal
          definition={draft.definition}
          onApply={(definition) => edit({ definition })}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog === 'versions' && set && (
        <Modal
          open
          title="Version history"
          description="Every record notes the version of this record set that made it."
          onClose={() => setDialog(null)}
        >
          <ol className="space-y-1">
            {set.versions.map((v, i) => (
              <li
                key={v.version}
                className="flex items-center gap-3 rounded-control px-1 py-2 text-sm"
              >
                <span
                  className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-xs font-medium ${i === 0 ? 'bg-text-primary text-bg-surface' : 'bg-bg-elevated text-text-secondary'}`}
                >
                  {v.version}
                </span>
                <span className="flex-1 text-text-primary">
                  {v.createdByName ?? 'Someone'}
                  {i === 0 && (
                    <span className="ml-2 text-xs text-text-muted">
                      Current
                    </span>
                  )}
                </span>
                <span className="text-text-muted">
                  {formatRelativeTime(v.dateCreated)}
                </span>
              </li>
            ))}
          </ol>
        </Modal>
      )}
      {dialog === 'delete' && set && (
        <DeleteModal
          title="Delete record set"
          description={
            <>
              This deletes{' '}
              <span className="font-medium text-text-primary">{set.name}</span>,
              the records kept for it and every view saved over it. Reports and
              exports already issued keep their own copy. Templates that use it
              must be changed first.
            </>
          }
          confirmText={set.name}
          actionLabel="Delete"
          onConfirm={handleDelete}
          onClose={() => setDialog(null)}
        />
      )}
    </>
  );
}
