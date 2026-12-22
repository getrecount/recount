import { useMemo, useState } from 'react';
import {
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient
} from '@tanstack/react-query';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  Bookmark,
  Calendar,
  Check,
  ChevronDown,
  ChevronRight,
  Columns3,
  Download,
  FilePlus2,
  Hourglass,
  ListFilter,
  Loader2,
  Plus,
  Search,
  SearchX,
  Share2,
  Trash2,
  X
} from 'lucide-react';

import Button from '@/components/Button';
import EmptyState from '@/components/EmptyState';
import ErrorMessage from '@/components/ErrorMessage';
import FormField from '@/components/FormField';
import Modal from '@/components/Modal';
import Popover, { MenuItem } from '@/components/Popover';
import Skeleton from '@/components/Skeleton';
import FilterEditor from '@/components/records/FilterEditor';
import { fieldClassName } from '@/components/fieldStyles';
import { describeFilter } from '@/utils/recordFilters';
import { ApiError } from '@/api/client';
import { queryKeys } from '@/api/queryKeys';
import type { RecordsApi } from '@/api/records';
import {
  formatInstant,
  formatRecordValue,
  isNumericType,
  lastDays
} from '@/utils/recordFormat';
import type {
  BrowsableRecordSet,
  HiddenField,
  RecordPage,
  RecordRow,
  View,
  VisibleField
} from '@/types/record';
import type { DateRange } from '@/types/report';
import { useTraceWord } from '@/hooks/useTraceWord';

const fieldInputClass = fieldClassName('sm', 'w-full');

// Serves both portal members and the team's project view; only RecordsApi differs.

const MAX_DEFAULT_COLUMNS = 8;

const COLUMN_FIELDS: VisibleField[] = [
  {
    key: 'workflow',
    label: 'Workflow',
    description: '',
    group: 'input',
    type: 'text'
  },
  {
    key: 'environment',
    label: 'Environment',
    description: '',
    group: 'input',
    type: 'text'
  },
  {
    key: 'status',
    label: 'Status',
    description: '',
    group: 'output',
    type: 'text'
  }
];

type Period =
  | { kind: 'days'; days: number }
  | { kind: 'range'; range: DateRange }
  | { kind: 'all' };

const PRESETS = [7, 30, 90, 365];

function describePeriod(period: Period): string {
  if (period.kind === 'all') {
    return 'All time';
  }
  if (period.kind === 'days') {
    return period.days === 365 ? 'Last 12 months' : `Last ${period.days} days`;
  }
  const day = (d: string) =>
    new Intl.DateTimeFormat('en-GB', {
      day: 'numeric',
      month: 'short',
      timeZone: 'UTC'
    }).format(new Date(`${d}T00:00:00Z`));
  return `${day(period.range.start)} – ${day(period.range.end)}`;
}

function defaultView(set: BrowsableRecordSet): View {
  return {
    recordSet: set.id,
    columns: set.fields
      .slice(0, MAX_DEFAULT_COLUMNS)
      .map((f) => ({ field: f.key })),
    filters: [],
    sort: [{ field: 'time', dir: 'desc' }]
  };
}

const HIDDEN_REASONS: Record<HiddenField['reason'], string> = {
  removed: 'has been removed',
  restricted: "isn't available here any more",
  not_sortable: "can't be sorted by any more"
};

function describeHidden(hidden: HiddenField[]): string {
  return hidden
    .map((h) => `"${h.field}" ${HIDDEN_REASONS[h.reason]}`)
    .join('; ');
}

function errorMessage(err: unknown, fallback: string) {
  return err instanceof ApiError ? err.message : fallback;
}

function toolClass(active = false) {
  return `inline-flex h-8 items-center gap-1.5 rounded-control border px-2.5 text-sm whitespace-nowrap transition-colors ${
    active
      ? 'border-border-strong bg-bg-elevated text-text-primary'
      : 'border-border text-text-secondary hover:border-border-strong hover:text-text-primary'
  }`;
}

function SaveViewModal({
  onSave,
  onClose
}: {
  onSave: (name: string) => Promise<void>;
  onClose: () => void;
}) {
  const [name, setName] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSave(e?: React.FormEvent) {
    e?.preventDefault();
    if (!name.trim()) {
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await onSave(name.trim());
      onClose();
    } catch (err) {
      setError(errorMessage(err, "Couldn't save the view. Please try again."));
      setSaving(false);
    }
  }

  return (
    <Modal
      open
      onClose={onClose}
      title="Save view"
      description="Keep these columns, filters and sorting to come back to. Only you see your saved views."
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button
            loading={saving}
            disabled={!name.trim()}
            onClick={() => handleSave()}
          >
            Save view
          </Button>
        </>
      }
    >
      <form onSubmit={handleSave} className="space-y-3">
        <FormField
          id="saved-view-name"
          label="Name"
          placeholder="Errors this month"
          maxLength={100}
          autoFocus
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
        {error && <ErrorMessage message={error} />}
      </form>
    </Modal>
  );
}

function PeriodPicker({
  period,
  range,
  onChange
}: {
  period: Period;
  range: DateRange;
  onChange: (period: Period) => void;
}) {
  return (
    <Popover
      width="w-64"
      trigger={({ open, toggle }) => (
        <button
          type="button"
          onClick={toggle}
          aria-expanded={open}
          className={toolClass(open)}
        >
          <Calendar size={14} className="text-text-muted" />
          {describePeriod(period)}
          <ChevronDown size={13} className="text-text-muted" />
        </button>
      )}
    >
      {(close) => (
        <div className="p-1.5">
          {PRESETS.map((days) => (
            <MenuItem
              key={days}
              icon={
                <Check
                  size={14}
                  className={
                    period.kind === 'days' && period.days === days
                      ? ''
                      : 'invisible'
                  }
                />
              }
              onClick={() => {
                onChange({ kind: 'days', days });
                close();
              }}
            >
              {describePeriod({ kind: 'days', days })}
            </MenuItem>
          ))}
          <MenuItem
            icon={
              <Check
                size={14}
                className={period.kind === 'all' ? '' : 'invisible'}
              />
            }
            onClick={() => {
              onChange({ kind: 'all' });
              close();
            }}
          >
            All time
          </MenuItem>
          <div className="mt-1.5 space-y-2 border-t border-border px-2.5 pb-1.5 pt-3">
            <p className="text-xs font-medium text-text-muted">Choose dates</p>
            <div className="grid grid-cols-2 gap-2">
              <input
                aria-label="From"
                type="date"
                className={fieldInputClass}
                value={range.start}
                max={range.end}
                onChange={(e) =>
                  e.target.value &&
                  onChange({
                    kind: 'range',
                    range: { ...range, start: e.target.value }
                  })
                }
              />
              <input
                aria-label="To"
                type="date"
                className={fieldInputClass}
                value={range.end}
                min={range.start}
                onChange={(e) =>
                  e.target.value &&
                  onChange({
                    kind: 'range',
                    range: { ...range, end: e.target.value }
                  })
                }
              />
            </div>
          </div>
        </div>
      )}
    </Popover>
  );
}

function ColumnPicker({
  fields,
  view,
  onChange
}: {
  fields: VisibleField[];
  view: View;
  onChange: (columns: View['columns']) => void;
}) {
  const hiddenCount = fields.filter(
    (f) => !view.columns.some((c) => c.field === f.key)
  ).length;
  return (
    <Popover
      width="w-64"
      trigger={({ open, toggle }) => (
        <button
          type="button"
          onClick={toggle}
          aria-expanded={open}
          className={toolClass(open)}
        >
          <Columns3 size={14} className="text-text-muted" />
          Columns
          {hiddenCount > 0 && (
            <span className="rounded bg-bg-elevated px-1.5 text-xs text-text-muted">
              {fields.length - hiddenCount}/{fields.length}
            </span>
          )}
        </button>
      )}
    >
      {() => (
        <div className="p-1.5">
          <div className="max-h-80 overflow-y-auto">
            {fields.map((f) => {
              const shown = view.columns.some((c) => c.field === f.key);
              return (
                <label
                  key={f.key}
                  className="flex cursor-pointer items-center gap-2.5 rounded-control px-2.5 py-1.5 text-sm text-text-primary hover:bg-bg-elevated"
                >
                  <input
                    type="checkbox"
                    checked={shown}
                    onChange={() =>
                      onChange(
                        shown
                          ? view.columns.filter((c) => c.field !== f.key)
                          : [...view.columns, { field: f.key }]
                      )
                    }
                  />
                  <span className="truncate">{f.label}</span>
                </label>
              );
            })}
          </div>
          {hiddenCount > 0 && (
            <button
              type="button"
              onClick={() =>
                onChange([
                  ...view.columns,
                  ...fields
                    .filter((f) => !view.columns.some((c) => c.field === f.key))
                    .map((f) => ({ field: f.key }))
                ])
              }
              className="mt-1 w-full rounded-control border-t border-border px-2.5 pb-1 pt-2 text-left text-xs text-text-muted hover:text-text-primary"
            >
              Show all columns
            </button>
          )}
        </div>
      )}
    </Popover>
  );
}

function cellValue(row: RecordRow, key: string): unknown {
  if (key in row.values) {
    return row.values[key];
  }
  return key === 'workflow'
    ? row.name
    : key === 'environment'
      ? row.environment
      : key === 'status'
        ? row.status
        : undefined;
}

function RecordsTable({
  set,
  view,
  rows,
  timezone,
  onOpen,
  onSort
}: {
  set: BrowsableRecordSet;
  view: View;
  rows: RecordRow[];
  timezone?: string;
  onOpen: (row: RecordRow) => void;
  onSort: (field: string) => void;
}) {
  const w = useTraceWord();
  const fields = new Map(set.fields.map((f) => [f.key, f]));
  const sort = view.sort[0] ?? { field: 'time', dir: 'desc' as const };
  const th =
    'whitespace-nowrap px-4 py-2.5 text-left text-xs font-medium text-text-muted';
  const sortable = (key: string) => key === 'time' || fields.get(key)?.sortable;
  const header = (key: string, label: string, numeric = false) => (
    <th key={key} className={`${th} ${numeric ? 'text-right' : ''}`}>
      {sortable(key) ? (
        <button
          type="button"
          onClick={() => onSort(key)}
          className={`group/sort inline-flex items-center gap-1 transition-colors hover:text-text-primary ${sort.field === key ? 'text-text-primary' : ''}`}
        >
          {label}
          {sort.field === key ? (
            sort.dir === 'asc' ? (
              <ArrowUp size={11} />
            ) : (
              <ArrowDown size={11} />
            )
          ) : (
            <ArrowDown
              size={11}
              className="opacity-0 transition-opacity group-hover/sort:opacity-40"
            />
          )}
        </button>
      ) : (
        label
      )}
    </th>
  );
  return (
    <div className="overflow-x-auto">
      <table className="w-full">
        <thead className="border-b border-border bg-bg-elevated/40">
          <tr>
            {header('time', 'Time')}
            {view.columns.map((c) => {
              const field = fields.get(c.field);
              return header(
                c.field,
                c.label ?? field?.label ?? c.field,
                !!field && isNumericType(field.type)
              );
            })}
            <th className="w-8" />
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr
              key={`${row.trace}-${row.childOrder ?? ''}`}
              onClick={() => onOpen(row)}
              className="group cursor-pointer border-b border-border/70 transition-colors last:border-0 hover:bg-bg-elevated/60"
            >
              <td className="relative whitespace-nowrap px-4 py-2.5 text-sm text-text-secondary">
                <span className="inline-flex items-center gap-2">
                  <span
                    title={
                      row.status === 'error'
                        ? `This ${w.one} had an error`
                        : row.status === 'warn'
                          ? `This ${w.one} had a warning`
                          : undefined
                    }
                    className={`absolute left-1.5 top-1/2 h-1.5 w-1.5 -translate-y-1/2 rounded-full ${row.status === 'error' ? 'bg-danger' : row.status === 'warn' ? 'bg-warning' : 'bg-transparent'}`}
                  />
                  {formatInstant(row.dateCreated, timezone)}
                  {row.item !== null && (
                    <span className="text-xs text-text-muted">#{row.item}</span>
                  )}
                  {row.live && <LiveMark />}
                </span>
              </td>
              {view.columns.map((c) => {
                const field = fields.get(c.field);
                const type = field?.type ?? 'text';
                const problem = row.problems?.[c.field];
                return (
                  <td
                    key={c.field}
                    className={`whitespace-nowrap px-4 py-2.5 text-sm ${problem ? 'text-warning' : 'text-text-primary'} ${isNumericType(type) ? 'text-right tabular-nums' : ''} ${type === 'id' ? 'font-mono text-[13px]' : ''}`}
                    title={
                      problem
                        ? `Problem: ${problem.replace(/_/g, ' ')}`
                        : undefined
                    }
                  >
                    {formatRecordValue(
                      cellValue(row, c.field),
                      type,
                      timezone,
                      field?.places
                    )}
                  </td>
                );
              })}
              <td className="pr-3 text-text-muted">
                <ChevronRight
                  size={14}
                  className="opacity-0 transition-opacity group-hover:opacity-100"
                />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {rows.some((r) => r.live) && (
        <p className="flex items-center gap-2 border-t border-border px-4 py-2.5 text-xs text-text-muted">
          <LiveMark />
          Provisional: this day’s data is still coming in, so these values may
          be updated.
        </p>
      )}
    </div>
  );
}

// Marks a row from a day still being collected; explained once under the table.
function LiveMark() {
  return (
    <span
      role="img"
      aria-label="Provisional"
      title="Provisional: this day’s data is still coming in, so these values may be updated"
      className="h-1.5 w-1.5 shrink-0 animate-pulse rounded-full bg-info"
    />
  );
}

const BANNER_TONES = {
  warning: { className: 'bg-warning-muted text-warning', Icon: AlertTriangle },
  success: { className: 'bg-success-muted text-success', Icon: Check },
  info: { className: 'bg-info-muted text-info', Icon: Hourglass }
};

function Banner({
  tone,
  children,
  action,
  onDismiss
}: {
  tone: keyof typeof BANNER_TONES;
  children: React.ReactNode;
  action?: React.ReactNode;
  onDismiss?: () => void;
}) {
  const { className, Icon } = BANNER_TONES[tone];
  return (
    <div
      className={`flex items-start gap-2.5 rounded-control px-3.5 py-2.5 text-sm ${className}`}
    >
      <Icon size={15} className="mt-0.5 shrink-0" />
      <p className="min-w-0 flex-1">{children}</p>
      {action && <div className="-my-1 shrink-0">{action}</div>}
      {onDismiss && (
        <button
          type="button"
          aria-label="Dismiss"
          onClick={onDismiss}
          className="shrink-0 opacity-70 hover:opacity-100"
        >
          <X size={14} />
        </button>
      )}
    </div>
  );
}

function countOf(count: number, noun: string, capped = false) {
  return `${count.toLocaleString('en')}${capped ? '+' : ''} ${count === 1 && !capped ? noun : `${noun}s`}`;
}

// The team's explorer lists rolled-up records, added about an hour after each
// day ends. Traces since are counted here and sampled on request.
function PendingNotice({
  page,
  sampling,
  onSample,
  onHide
}: {
  page: RecordPage;
  sampling: boolean;
  onSample: () => void;
  onHide: () => void;
}) {
  const pending = page.pending ?? 0;
  const left = countOf(pending, 'recent trace', page.pendingCapped);
  if (sampling) {
    return (
      <Banner
        tone="info"
        action={
          <Button variant="secondary" size="sm" onClick={onHide}>
            Hide them
          </Button>
        }
      >
        Including the latest {countOf(page.sampled ?? 0, 'trace')} not added
        yet.
        {pending > 0 &&
          ` ${pending === 1 && !page.pendingCapped ? 'The other is' : `The other ${countOf(pending, 'trace', page.pendingCapped)} are`} added about an hour after their day ends.`}
      </Banner>
    );
  }
  return (
    <Banner
      tone="info"
      action={
        <Button variant="secondary" size="sm" onClick={onSample}>
          Preview them
        </Button>
      }
    >
      {left} {pending === 1 && !page.pendingCapped ? 'isn’t' : 'aren’t'} shown
      yet. Each day&apos;s records are added about an hour after it ends.
    </Banner>
  );
}

export default function RecordsExplorer({
  api,
  timezone,
  onOpen,
  onOpenExports,
  onShareView,
  onAddToReport,
  activeSetId,
  onActiveSetChange,
  setActions,
  empty,
  preview = false
}: {
  api: RecordsApi;
  timezone?: string;
  onOpen: (recordSetId: string, row: RecordRow) => void;
  onOpenExports?: () => void;
  onShareView?: (view: View) => void;
  onAddToReport?: (view: View, name: string) => Promise<void>;
  // Controlled when the page keeps it in its URL.
  activeSetId?: string | null;
  onActiveSetChange?: (recordSetId: string) => void;
  setActions?: (set: BrowsableRecordSet) => React.ReactNode;
  empty?: React.ReactNode;
  // A team member previewing a portal: exports ask first, since they're issued
  // to the portal's members. Null while unknown: no export until it is.
  preview?: boolean | null;
}) {
  const queryClient = useQueryClient();
  const setsQuery = useQuery({
    queryKey: queryKeys.browsableRecordSets(api.scope),
    queryFn: ({ signal }) => api.recordSets(signal)
  });
  const sets = useMemo(() => setsQuery.data ?? [], [setsQuery.data]);
  const [ownActiveId, setOwnActiveId] = useState<string | null>(null);
  const chosenId = activeSetId !== undefined ? activeSetId : ownActiveId;
  const active = sets.find((s) => s.id === chosenId) ?? sets[0] ?? null;

  const [period, setPeriod] = useState<Period>({ kind: 'days', days: 30 });
  // Record dates are in the project's timezone.
  const range =
    period.kind === 'range'
      ? period.range
      : lastDays(period.kind === 'days' ? period.days : 30, timezone);
  const allTime = period.kind === 'all';
  const [edited, setView] = useState<View | null>(null);
  const view =
    active && edited?.recordSet === active.id
      ? edited
      : active
        ? defaultView(active)
        : null;
  // Sampling un-rolled-up runs is on request, not every visit.
  const [sampledSetId, setSampledSetId] = useState<string | null>(null);
  const sampling = !!api.canSample && sampledSetId === active?.id;
  const [savingView, setSavingView] = useState(false);
  const [confirmingExport, setConfirmingExport] = useState(false);
  const [addingToReport, setAddingToReport] = useState(false);
  const [lookup, setLookup] = useState('');
  const [notice, setNotice] = useState<{
    message: string;
    exports?: boolean;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);

  const idField = active?.fields.find((f) => f.type === 'id') ?? null;
  const filterFields = active ? [...active.fields, ...COLUMN_FIELDS] : [];
  const fieldMap = new Map(filterFields.map((f) => [f.key, f]));
  const effectiveRange = allTime ? null : range;

  const recordsQuery = useInfiniteQuery({
    queryKey: queryKeys.records(api.scope, view?.recordSet ?? '', {
      view,
      range: effectiveRange,
      sample: sampling
    }),
    queryFn: ({ pageParam, signal }) =>
      api.query(
        view!.recordSet,
        {
          view: view!,
          range: effectiveRange,
          after: pageParam,
          ...(sampling && { sample: true })
        },
        signal
      ),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.next,
    enabled: !!view,
    staleTime: 30_000
  });
  const rows = recordsQuery.data?.pages.flatMap((p) => p.rows) ?? [];
  const first = recordsQuery.data?.pages[0];
  const hidden = first?.hidden ?? [];
  const waiting =
    !!api.canSample &&
    !sampling &&
    (first?.pending ?? 0) > 0 &&
    !!view &&
    view.filters.length === 0;

  const viewsQuery = useQuery({
    queryKey: queryKeys.savedViews(api.scope),
    queryFn: ({ signal }) => api.views!.list(signal),
    enabled: !!api.views
  });
  const savedViews = (viewsQuery.data ?? []).filter(
    (v) => v.recordSet === active?.id
  );

  const exportMutation = useMutation({
    mutationFn: () =>
      api.requestExport({ view: view!, range, name: undefined }),
    onSuccess: () => {
      setError(null);
      setConfirmingExport(false);
      setNotice({
        message:
          "Export queued. It'll be listed with your reports as soon as it's ready.",
        exports: true
      });
    },
    onError: (err) => {
      setConfirmingExport(false);
      setError(errorMessage(err, "Couldn't start the export."));
    }
  });

  async function saveView(name: string) {
    await api.views!.create(name, view!);
    await queryClient.invalidateQueries({
      queryKey: queryKeys.savedViews(api.scope)
    });
    setNotice({ message: `Saved "${name}".` });
  }

  async function removeView(viewId: string) {
    try {
      await api.views!.remove(viewId);
      await queryClient.invalidateQueries({
        queryKey: queryKeys.savedViews(api.scope)
      });
    } catch (err) {
      setError(errorMessage(err, "Couldn't delete the view."));
    }
  }

  function chooseSet(id: string) {
    if (onActiveSetChange) {
      onActiveSetChange(id);
    } else {
      setOwnActiveId(id);
    }
    setLookup('');
  }

  function setSort(field: string) {
    if (!view) {
      return;
    }
    const current = view.sort[0];
    const dir =
      current?.field === field && current.dir === 'desc' ? 'asc' : 'desc';
    setView({ ...view, sort: [{ field, dir }] });
  }

  function applyLookup(e: React.FormEvent) {
    e.preventDefault();
    if (!view || !idField) {
      return;
    }
    const others = view.filters.filter(
      (f) => !(f.field === idField.key && f.op === 'is')
    );
    const value = lookup.trim();
    setView({
      ...view,
      filters: value
        ? [...others, { field: idField.key, op: 'is', value }]
        : others
    });
    if (value) {
      setPeriod({ kind: 'all' });
    }
  }

  if (setsQuery.isPending) {
    return <Skeleton className="h-64 w-full" />;
  }
  if (setsQuery.isError) {
    return (
      <ErrorMessage message="Records couldn't be loaded." variant="banner" />
    );
  }
  if (!active || !view) {
    return (
      empty ?? (
        <EmptyState
          title="No records yet"
          description="Once the team starts keeping records of these workflows' runs, you'll be able to search and export them here."
        />
      )
    );
  }

  const shareable = !!onShareView || !!onAddToReport;

  return (
    <div className="space-y-4">
      {(sets.length > 1 || setActions) && (
        <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-2 border-b border-border">
          <nav
            aria-label="Record set"
            className="-mb-px flex min-w-0 gap-5 overflow-x-auto"
          >
            {sets.map((s) => (
              <button
                key={s.id}
                type="button"
                aria-pressed={s.id === active.id}
                onClick={() => chooseSet(s.id)}
                className={`whitespace-nowrap border-b-2 pb-2.5 text-sm font-medium transition-colors ${
                  s.id === active.id
                    ? 'border-text-primary text-text-primary'
                    : 'border-transparent text-text-muted hover:text-text-primary'
                }`}
              >
                {s.name}
              </button>
            ))}
          </nav>
          {setActions && (
            <div className="flex items-center gap-1 pb-1.5">
              {setActions(active)}
            </div>
          )}
        </div>
      )}

      {first?.liveOmitted && (
        <Banner tone="warning">
          There are too many recent traces to list here. They&apos;re added
          about an hour after their day ends; earlier days are complete.
        </Banner>
      )}
      {api.canSample &&
        first &&
        ((sampling ? first.sampled : first.pending) ?? 0) > 0 && (
          <PendingNotice
            page={first}
            sampling={sampling}
            onSample={() => setSampledSetId(active.id)}
            onHide={() => setSampledSetId(null)}
          />
        )}
      {hidden.length > 0 && (
        <Banner tone="warning">
          Part of this view isn&apos;t shown: {describeHidden(hidden)}.
        </Banner>
      )}
      {notice && (
        <Banner tone="success" onDismiss={() => setNotice(null)}>
          {notice.message}
          {onOpenExports && notice.exports && (
            <>
              {' '}
              <button
                type="button"
                onClick={onOpenExports}
                className="font-medium underline underline-offset-2"
              >
                See exports
              </button>
            </>
          )}
        </Banner>
      )}
      {error && <ErrorMessage message={error} variant="banner" />}

      {/* Not overflow-hidden: the toolbar's menus hang below it. */}
      <div className="rounded-surface border border-border bg-bg-surface">
        <div className="flex flex-wrap items-center gap-2 border-b border-border px-3 py-2.5">
          <PeriodPicker period={period} range={range} onChange={setPeriod} />
          {idField && (
            <form onSubmit={applyLookup} className="relative">
              <Search
                size={14}
                className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-text-muted"
              />
              <input
                aria-label={`Find by ${idField.label}`}
                placeholder={`Find by ${idField.label.toLowerCase()}`}
                className={fieldClassName('sm', 'h-8 w-56 pl-8')}
                value={lookup}
                onChange={(e) => setLookup(e.target.value)}
              />
            </form>
          )}
          <Popover
            width="w-80"
            trigger={({ open, toggle }) => (
              <button
                type="button"
                onClick={toggle}
                aria-expanded={open}
                className={toolClass(open)}
              >
                <ListFilter size={14} className="text-text-muted" />
                Filter
              </button>
            )}
          >
            {(close) => (
              <FilterEditor
                fields={filterFields}
                onAdd={(filter) => {
                  setView({ ...view, filters: [...view.filters, filter] });
                  close();
                }}
                onCancel={close}
              />
            )}
          </Popover>
          <ColumnPicker
            fields={active.fields}
            view={view}
            onChange={(columns) => setView({ ...view, columns })}
          />

          <div className="ml-auto flex items-center gap-2">
            {api.views && (
              <Popover
                align="right"
                width="w-64"
                trigger={({ open, toggle }) => (
                  <button
                    type="button"
                    onClick={toggle}
                    aria-expanded={open}
                    className={toolClass(open)}
                  >
                    <Bookmark size={14} className="text-text-muted" />
                    Views
                    <ChevronDown size={13} className="text-text-muted" />
                  </button>
                )}
              >
                {(close) => (
                  <div className="p-1.5">
                    {savedViews.length === 0 ? (
                      <p className="px-2.5 py-2 text-sm text-text-muted">
                        No saved views yet.
                      </p>
                    ) : (
                      savedViews.map((v) => (
                        <div
                          key={v.id}
                          className="group flex items-center rounded-control hover:bg-bg-elevated"
                        >
                          <button
                            type="button"
                            onClick={() => {
                              setView(v.view);
                              close();
                            }}
                            className="min-w-0 flex-1 truncate px-2.5 py-2 text-left text-sm text-text-primary"
                          >
                            {v.name}
                            {v.shared && (
                              <span className="ml-2 text-xs text-text-muted">
                                Shared
                              </span>
                            )}
                          </button>
                          {!v.shared && (
                            <button
                              type="button"
                              aria-label={`Delete ${v.name}`}
                              onClick={() => removeView(v.id)}
                              className="mr-1 rounded p-1.5 text-text-muted opacity-0 transition-opacity hover:text-danger group-hover:opacity-100"
                            >
                              <Trash2 size={13} />
                            </button>
                          )}
                        </div>
                      ))
                    )}
                    <div className="mt-1 border-t border-border pt-1">
                      <MenuItem
                        icon={<Plus size={14} />}
                        onClick={() => {
                          close();
                          setSavingView(true);
                        }}
                      >
                        Save current view…
                      </MenuItem>
                    </div>
                  </div>
                )}
              </Popover>
            )}
            {shareable && (
              <Popover
                align="right"
                width="w-72"
                trigger={({ open, toggle }) => (
                  <button
                    type="button"
                    onClick={toggle}
                    aria-expanded={open}
                    className={toolClass(open)}
                  >
                    {addingToReport ? (
                      <Loader2 size={14} className="animate-spin" />
                    ) : (
                      <Share2 size={14} className="text-text-muted" />
                    )}
                    Share
                  </button>
                )}
              >
                {(close) => (
                  <div className="p-1.5">
                    {onShareView && (
                      <MenuItem
                        icon={<Share2 size={14} />}
                        hint="Its members can open this view in their portal."
                        onClick={() => {
                          close();
                          onShareView(view);
                        }}
                      >
                        Share with a portal
                      </MenuItem>
                    )}
                    {onAddToReport && (
                      <MenuItem
                        icon={<FilePlus2 size={14} />}
                        hint="A report template with these columns and filters, to issue or schedule."
                        onClick={async () => {
                          close();
                          setAddingToReport(true);
                          try {
                            await onAddToReport(view, active.name);
                          } catch (err) {
                            setError(
                              errorMessage(
                                err,
                                "Couldn't make the report template."
                              )
                            );
                            setAddingToReport(false);
                          }
                        }}
                      >
                        Add to a report
                      </MenuItem>
                    )}
                  </div>
                )}
              </Popover>
            )}
            <button
              type="button"
              onClick={() =>
                preview ? setConfirmingExport(true) : exportMutation.mutate()
              }
              disabled={allTime || preview === null || exportMutation.isPending}
              title={
                allTime
                  ? 'Choose dates to export'
                  : 'A fixed copy of these rows, issued as a report anyone can verify'
              }
              className={`${toolClass()} disabled:cursor-not-allowed disabled:opacity-50`}
            >
              {exportMutation.isPending ? (
                <Loader2 size={14} className="animate-spin" />
              ) : (
                <Download size={14} className="text-text-muted" />
              )}
              Export CSV
            </button>
          </div>
        </div>

        {view.filters.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5 border-b border-border px-3 py-2">
            {view.filters.map((filter, i) => (
              <span
                key={i}
                className="inline-flex items-center gap-1 rounded-control border border-border bg-bg-elevated py-0.5 pl-2.5 pr-1 text-xs text-text-primary"
              >
                {describeFilter(filter, fieldMap)}
                <button
                  type="button"
                  aria-label="Remove filter"
                  onClick={() =>
                    setView({
                      ...view,
                      filters: view.filters.filter((_, j) => j !== i)
                    })
                  }
                  className="rounded-control p-0.5 text-text-muted transition-colors hover:bg-bg-overlay hover:text-text-primary"
                >
                  <X size={12} />
                </button>
              </span>
            ))}
            <button
              type="button"
              onClick={() => {
                setView({ ...view, filters: [] });
                setLookup('');
              }}
              className="ml-1 text-xs text-text-muted hover:text-text-primary"
            >
              Clear all
            </button>
          </div>
        )}

        {recordsQuery.isPending ? (
          <div className="space-y-2 p-4">
            {Array.from({ length: 6 }, (_, i) => (
              <Skeleton key={i} className="h-8 w-full" />
            ))}
          </div>
        ) : recordsQuery.isError ? (
          <div className="p-4">
            <ErrorMessage
              message={errorMessage(
                recordsQuery.error,
                "These records couldn't be loaded."
              )}
            />
          </div>
        ) : rows.length === 0 && waiting ? (
          <div className="flex flex-col items-center gap-1 px-6 py-16 text-center">
            <p className="text-sm font-medium text-text-primary">
              No records yet
            </p>
            <p className="text-sm text-text-muted">
              Each day&apos;s records are added about an hour after it ends.
              Preview them above to see the latest now.
            </p>
          </div>
        ) : rows.length === 0 ? (
          <div className="flex flex-col items-center gap-3 px-6 py-16 text-center">
            <SearchX size={28} className="text-border-strong" />
            <div>
              <p className="text-sm font-medium text-text-primary">
                No records match
              </p>
              <p className="mt-1 text-sm text-text-muted">
                {allTime
                  ? 'Try fewer filters.'
                  : 'Try other dates or fewer filters.'}
              </p>
            </div>
            {(view.filters.length > 0 || !allTime) && (
              <div className="flex gap-2">
                {view.filters.length > 0 && (
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => {
                      setView({ ...view, filters: [] });
                      setLookup('');
                    }}
                  >
                    Clear filters
                  </Button>
                )}
                {!allTime && (
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => setPeriod({ kind: 'all' })}
                  >
                    Search all time
                  </Button>
                )}
              </div>
            )}
          </div>
        ) : (
          <RecordsTable
            set={active}
            view={first?.view ?? view}
            rows={rows}
            timezone={timezone}
            onOpen={(row) => onOpen(active.id, row)}
            onSort={setSort}
          />
        )}

        {rows.length > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-b-surface border-t border-border bg-bg-elevated/30 px-4 py-2.5 text-xs text-text-muted">
            <span>
              {first?.total !== undefined &&
                countOf(first.total, 'record', first.totalCapped)}
              {rows.some((r) => r.live) &&
                ' · Provisional rows may be updated as data comes in; an export keeps the values as they were when exported.'}
            </span>
            {recordsQuery.hasNextPage && (
              <Button
                variant="secondary"
                size="sm"
                onClick={() => recordsQuery.fetchNextPage()}
                loading={recordsQuery.isFetchingNextPage}
              >
                Load more
              </Button>
            )}
          </div>
        )}
      </div>

      {savingView && (
        <SaveViewModal onSave={saveView} onClose={() => setSavingView(false)} />
      )}
      {confirmingExport && (
        <Modal
          open
          onClose={() => setConfirmingExport(false)}
          title="Export into this portal?"
          description="You're previewing as a member. The export is listed in this portal's Reports, where its members see it."
          footer={
            <>
              <Button
                variant="secondary"
                onClick={() => setConfirmingExport(false)}
              >
                Cancel
              </Button>
              <Button
                loading={exportMutation.isPending}
                onClick={() => exportMutation.mutate()}
              >
                Export CSV
              </Button>
            </>
          }
        />
      )}
    </div>
  );
}
