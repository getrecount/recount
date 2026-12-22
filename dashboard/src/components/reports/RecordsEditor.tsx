import { useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  ChevronDown,
  ChevronRight,
  Filter as FilterIcon,
  Plus,
  Trash2,
  X
} from 'lucide-react';

import FilterEditor from '@/components/records/FilterEditor';
import { describeFilter } from '@/utils/recordFilters';
import { MAX_VIEW_COLUMNS } from '@/utils/recordFields';
import { withoutRecords } from '@/utils/reportTemplate';
import type {
  RecordSet,
  TrackedField,
  View,
  VisibleField
} from '@/types/record';
import type { ReportRecords, TemplateDefinition } from '@/types/report';
import Select from '@/components/Select';
import { fieldClassName } from '@/components/fieldStyles';

// Each entry is a CSV issued with every report; the report shows its counts and totals.

// Only fields every audience may see, as others would be refused for a portal
// template. Falls back to the time.
const defaultColumns = (set: RecordSet | undefined) => {
  const fields = (set?.definition.fields ?? [])
    .filter((f) => f.portals === undefined)
    .slice(0, MAX_VIEW_COLUMNS)
    .map((f) => ({ field: f.key }));
  return fields.length > 0 ? fields : [{ field: 'time' }];
};

const inputClass = fieldClassName('sm');

// `records`, `records-2`...
function newId(taken: string[]): string {
  let id = 'records';
  for (let n = 2; taken.includes(id); n++) {
    id = `records-${n}`;
  }
  return id;
}

function asVisible(field: TrackedField): VisibleField {
  const { key, label, description, group, type, sortable, places } = field;
  return { key, label, description, group, type, sortable, places };
}

// The columns leading a CSV. At least one stays, as a view needs.
function ColumnOrder({
  fields,
  columns,
  onChange
}: {
  fields: TrackedField[];
  columns: View['columns'];
  onChange: (columns: View['columns']) => void;
}) {
  const labels = new Map(fields.map((f) => [f.key, f.label]));
  const unused = fields.filter((f) => !columns.some((c) => c.field === f.key));
  const move = (from: number, to: number) => {
    const next = [...columns];
    const [column] = next.splice(from, 1);
    next.splice(to, 0, column);
    onChange(next);
  };
  return (
    <div className="space-y-1.5">
      <p className="text-sm text-text-secondary">
        CSV columns, in order (any other fields follow)
      </p>
      <ol className="space-y-1">
        {columns.map((c, i) => (
          <li
            key={c.field}
            className="flex items-center gap-2 text-sm text-text-primary"
          >
            <span className="w-5 text-right text-xs tabular-nums text-text-muted">
              {i + 1}
            </span>
            <span className="flex-1">
              {c.label ?? labels.get(c.field) ?? c.field}
            </span>
            <button
              type="button"
              aria-label="Move up"
              disabled={i === 0}
              onClick={() => move(i, i - 1)}
              className="text-text-muted hover:text-text-primary disabled:opacity-30"
            >
              <ArrowUp size={14} />
            </button>
            <button
              type="button"
              aria-label="Move down"
              disabled={i === columns.length - 1}
              onClick={() => move(i, i + 1)}
              className="text-text-muted hover:text-text-primary disabled:opacity-30"
            >
              <ArrowDown size={14} />
            </button>
            <button
              type="button"
              aria-label="Remove column"
              disabled={columns.length === 1}
              onClick={() => onChange(columns.filter((_, j) => j !== i))}
              className="text-text-muted hover:text-text-primary disabled:opacity-30"
            >
              <X size={14} />
            </button>
          </li>
        ))}
      </ol>
      {unused.length > 0 && columns.length < MAX_VIEW_COLUMNS && (
        <Select
          aria-label="Add a column"
          size="sm"
          value=""
          onChange={(e) => onChange([...columns, { field: e.target.value }])}
        >
          <option value="">Add a column…</option>
          {unused.map((f) => (
            <option key={f.key} value={f.key}>
              {f.label}
            </option>
          ))}
        </Select>
      )}
    </div>
  );
}

function RecordsForm({
  value,
  recordSets,
  onChange
}: {
  value: ReportRecords;
  recordSets: RecordSet[];
  onChange: (value: ReportRecords) => void;
}) {
  const [addingFilter, setAddingFilter] = useState(false);
  const set = recordSets.find((s) => s.id === value.view.recordSet);
  const fields = set?.definition.fields ?? [];
  const view = value.view;
  const setView = (next: Partial<View>) =>
    onChange({ ...value, view: { ...view, ...next } });
  const sortable = fields.filter((f) => f.type === 'id' || f.sortable);
  const totalable = fields.filter(
    (f) => f.type === 'number' || f.type === 'money'
  );
  const sort = view.sort[0] ?? { field: 'time', dir: 'desc' as const };
  // Later sort keys stay, less the one now first.
  const setSort = (first: View['sort'][number]) =>
    setView({
      sort: [
        first,
        ...view.sort.slice(1).filter((s) => s.field !== first.field)
      ]
    });

  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="flex flex-col gap-1 text-sm text-text-secondary">
          Title
          <input
            className={inputClass}
            value={value.title}
            maxLength={120}
            onChange={(e) => onChange({ ...value, title: e.target.value })}
          />
        </label>
        <label className="flex flex-col gap-1 text-sm text-text-secondary">
          Record set
          <Select
            size="sm"
            value={view.recordSet}
            onChange={(e) => {
              const next = recordSets.find((s) => s.id === e.target.value);
              onChange({
                ...value,
                view: {
                  recordSet: e.target.value,
                  columns: defaultColumns(next),
                  filters: [],
                  sort: [{ field: 'time', dir: 'desc' }]
                },
                totals: undefined
              });
            }}
          >
            {!set && (
              <option value={view.recordSet}>Choose a record set…</option>
            )}
            {recordSets.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </Select>
        </label>
      </div>

      {set && (
        <>
          <ColumnOrder
            fields={fields}
            columns={view.columns}
            onChange={(columns) => setView({ columns })}
          />

          <div className="space-y-1.5">
            <p className="text-sm text-text-secondary">Records included</p>
            <div className="flex flex-wrap items-center gap-2">
              {view.filters.map((filter, i) => (
                <span
                  key={i}
                  className="inline-flex items-center gap-1 rounded-control bg-bg-elevated px-2.5 py-1 text-xs text-text-secondary"
                >
                  {describeFilter(
                    filter,
                    new Map(fields.map((f) => [f.key, asVisible(f)]))
                  )}
                  <button
                    type="button"
                    aria-label="Remove filter"
                    onClick={() =>
                      setView({
                        filters: view.filters.filter((_, j) => j !== i)
                      })
                    }
                    className="text-text-muted hover:text-text-primary"
                  >
                    <X size={12} />
                  </button>
                </span>
              ))}
              {!addingFilter && (
                <button
                  type="button"
                  onClick={() => setAddingFilter(true)}
                  className="inline-flex items-center gap-1 text-xs text-text-secondary hover:text-text-primary"
                >
                  <FilterIcon size={12} />
                  Add filter
                </button>
              )}
            </div>
            {addingFilter && (
              <div className="max-w-md card">
                <FilterEditor
                  fields={fields.map(asVisible)}
                  onAdd={(filter) => {
                    setView({ filters: [...view.filters, filter] });
                    setAddingFilter(false);
                  }}
                  onCancel={() => setAddingFilter(false)}
                />
              </div>
            )}
            <div className="flex flex-wrap items-center gap-2 text-sm text-text-secondary">
              <span>Sorted by</span>
              <Select
                aria-label="Sort by"
                size="sm"
                value={sort.field}
                onChange={(e) =>
                  setSort({ field: e.target.value, dir: sort.dir })
                }
              >
                <option value="time">Time</option>
                {sortable.map((f) => (
                  <option key={f.key} value={f.key}>
                    {f.label}
                  </option>
                ))}
              </Select>
              <Select
                aria-label="Sort direction"
                size="sm"
                value={sort.dir}
                onChange={(e) =>
                  setSort({
                    field: sort.field,
                    dir: e.target.value as 'asc' | 'desc'
                  })
                }
              >
                <option value="desc">
                  {sort.field === 'time' ? 'newest first' : 'largest first'}
                </option>
                <option value="asc">
                  {sort.field === 'time' ? 'oldest first' : 'smallest first'}
                </option>
              </Select>
            </div>
          </div>

          {totalable.length > 0 && (
            <fieldset className="space-y-1.5">
              <legend className="text-sm text-text-secondary">
                Totals, over every matching record
              </legend>
              <div className="flex flex-wrap gap-x-4 gap-y-1">
                {totalable.map((f) => {
                  const on = value.totals?.includes(f.key) ?? false;
                  return (
                    <label
                      key={f.key}
                      className="flex items-center gap-2 text-sm text-text-primary"
                    >
                      <input
                        type="checkbox"
                        checked={on}
                        onChange={() => {
                          const totals = on
                            ? (value.totals ?? []).filter((k) => k !== f.key)
                            : [...(value.totals ?? []), f.key];
                          onChange({
                            ...value,
                            totals: totals.length > 0 ? totals : undefined
                          });
                        }}
                      />
                      {f.label}
                    </label>
                  );
                })}
              </div>
            </fieldset>
          )}
        </>
      )}
    </div>
  );
}

export default function RecordsEditor({
  definition,
  recordSets,
  onChange
}: {
  definition: TemplateDefinition;
  recordSets: RecordSet[];
  onChange: (definition: TemplateDefinition) => void;
}) {
  const records = definition.records ?? [];
  const [open, setOpen] = useState<string | null>(null);
  const setRecords = (next: ReportRecords[]) => {
    onChange(
      next.length > 0
        ? { ...definition, records: next }
        : withoutRecords(definition)
    );
  };

  function add() {
    const set = recordSets[0];
    const id = newId(records.map((r) => r.id));
    setRecords([
      ...records,
      {
        id,
        title: set?.name ?? 'Records',
        view: {
          recordSet: set?.id ?? '',
          columns: defaultColumns(set),
          filters: [],
          sort: [{ field: 'time', dir: 'desc' }]
        }
      }
    ]);
    setOpen(id);
  }

  return (
    <div className="space-y-3">
      {records.length > 0 && (
        <ol className="card divide-y divide-border">
          {records.map((r, i) => {
            const expanded = open === r.id;
            const set = recordSets.find((s) => s.id === r.view.recordSet);
            return (
              <li key={r.id}>
                <div className="flex items-center gap-2 px-3 py-2">
                  <button
                    type="button"
                    onClick={() => setOpen(expanded ? null : r.id)}
                    aria-expanded={expanded}
                    className="flex min-w-0 flex-1 items-center gap-2 text-left text-sm"
                  >
                    {expanded ? (
                      <ChevronDown
                        size={14}
                        className="shrink-0 text-text-muted"
                      />
                    ) : (
                      <ChevronRight
                        size={14}
                        className="shrink-0 text-text-muted"
                      />
                    )}
                    <span className="font-medium text-text-primary">
                      {r.title}
                    </span>
                    {set && (
                      <span className="truncate text-text-muted">
                        {set.name}
                      </span>
                    )}
                  </button>
                  <button
                    type="button"
                    aria-label={`Remove ${r.title}`}
                    onClick={() =>
                      setRecords(records.filter((_, j) => j !== i))
                    }
                    className="rounded p-1 text-text-muted hover:text-danger"
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
                {expanded && (
                  <div className="border-t border-border px-3 py-3">
                    <RecordsForm
                      value={r}
                      recordSets={recordSets}
                      onChange={(next) =>
                        setRecords(records.map((b, j) => (j === i ? next : b)))
                      }
                    />
                  </div>
                )}
              </li>
            );
          })}
        </ol>
      )}
      <div className="flex flex-wrap items-center gap-3">
        <button
          type="button"
          onClick={add}
          className="inline-flex items-center gap-1 text-sm text-text-secondary hover:text-text-primary"
        >
          <Plus size={14} />
          Add records
        </button>
        {records.length > 0 && (
          <label className="flex items-center gap-2 text-sm text-text-secondary">
            <input
              type="checkbox"
              checked={definition.includeTraces === true}
              onChange={(e) =>
                onChange({
                  ...definition,
                  includeTraces: e.target.checked || undefined
                })
              }
            />
            Issue the traces behind every record with the report
          </label>
        )}
      </div>
    </div>
  );
}
