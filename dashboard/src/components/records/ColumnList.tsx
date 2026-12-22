import { useState } from 'react';
import {
  Calendar,
  CalendarClock,
  DollarSign,
  Fingerprint,
  GripVertical,
  Hash,
  Percent,
  Plus,
  ToggleLeft,
  Trash2,
  Type
} from 'lucide-react';

import Popover, { MenuItem } from '@/components/Popover';
import Select from '@/components/Select';
import { fieldClassName } from '@/components/fieldStyles';
import { isNumericType } from '@/utils/recordFormat';
import {
  COLUMN_PLACES,
  columnPlace,
  describeSource,
  fieldKeyFrom,
  MAX_FIELDS,
  type ColumnPlace
} from '@/utils/recordFields';
import type {
  FieldSource,
  FieldType,
  RecordGrain,
  TrackedField
} from '@/types/record';
import type { ReportPortal } from '@/types/report';
import type { TraceDetail } from '@/types/trace';

const fieldInputClass = fieldClassName('sm', 'w-full');

// A record set's columns, grouped by source: built in, the trace's, or each item's.

const TYPE_LABELS: Record<FieldType, string> = {
  text: 'Text',
  id: 'ID (exact lookup)',
  number: 'Number',
  money: 'Money',
  percent: 'Percent',
  date: 'Date',
  datetime: 'Date and time',
  boolean: 'Yes or no'
};

// Up to MAX_PLACES (db/src/recordValues.ts).
const PLACES = [0, 1, 2, 3, 4, 5, 6];

// "2 decimal places (1.23)", "Whole numbers (1)", "2 decimal places (12.35%)".
function placesLabel(places: number, type: FieldType): string {
  const example = (12.345678).toFixed(places);
  const shown =
    type === 'money'
      ? `$${example}`
      : type === 'percent'
        ? `${example}%`
        : example;
  const what =
    places === 0
      ? 'Whole numbers'
      : `${places} decimal place${places === 1 ? '' : 's'}`;
  return `${what} (${shown})`;
}

const TYPE_ICONS: Record<FieldType, React.ComponentType<{ size?: number }>> = {
  text: Type,
  id: Fingerprint,
  number: Hash,
  money: DollarSign,
  percent: Percent,
  date: Calendar,
  datetime: CalendarClock,
  boolean: ToggleLeft
};

const BUILTINS: {
  field: Extract<FieldSource, { kind: 'builtin' }>['field'];
  label: string;
  type: FieldType;
  hint: string;
}[] = [
  { field: 'trace_id', label: 'Trace ID', type: 'id', hint: 'Its ID' },
  { field: 'workflow', label: 'Workflow', type: 'text', hint: 'Its name' },
  {
    field: 'environment',
    label: 'Environment',
    type: 'text',
    hint: 'Where it ran'
  },
  { field: 'time', label: 'Time', type: 'datetime', hint: 'When it started' },
  {
    field: 'duration',
    label: 'Duration (ms)',
    type: 'number',
    hint: 'How long it took'
  },
  {
    field: 'status',
    label: 'Status',
    type: 'text',
    hint: 'Error, warning or ok'
  },
  { field: 'alerts', label: 'Alerts', type: 'text', hint: 'Any alerts raised' }
];

function coverageText(found: number, of: number): string | null {
  if (of === 0 || found >= of) {
    return null;
  }
  if (found === 0) {
    return 'None';
  }
  const p = (found / of) * 100;
  return p < 1 ? '<1%' : `${Math.min(99, Math.round(p))}%`;
}

function Check({
  label,
  checked,
  onChange
}: {
  label: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-control border border-border px-2.5 py-1 text-xs text-text-primary transition-colors hover:bg-bg-elevated">
      <input
        type="checkbox"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        className="accent-[var(--color-accent)]"
      />
      {label}
    </label>
  );
}

function ColumnSettings({
  field,
  keyFixed,
  portals,
  onChange,
  onRemove
}: {
  field: TrackedField;
  keyFixed: boolean;
  portals: ReportPortal[];
  onChange: (field: TrackedField) => void;
  onRemove: () => void;
}) {
  const small = 'mb-1 block text-xs font-medium text-text-muted';
  return (
    <div className="mx-2 mb-2 space-y-3 rounded-control border border-border bg-bg-surface p-3">
      <label className="block">
        <span className={small}>Name</span>
        <input
          aria-label="Column name"
          className={fieldInputClass}
          value={field.label}
          maxLength={100}
          onChange={(e) => onChange({ ...field, label: e.target.value })}
        />
      </label>
      <div className="grid grid-cols-2 gap-2">
        <label className="block">
          <span className={small}>Type</span>
          <Select
            aria-label="Type"
            size="sm"
            className="w-full"
            value={field.type}
            onChange={(e) => {
              const type = e.target.value as FieldType;
              onChange({
                ...field,
                type,
                places: isNumericType(type) ? field.places : undefined
              });
            }}
          >
            {Object.entries(TYPE_LABELS).map(([type, label]) => (
              <option key={type} value={type}>
                {label}
              </option>
            ))}
          </Select>
        </label>
        {isNumericType(field.type) && (
          <label className="block">
            <span className={small}>Round to</span>
            <Select
              aria-label="Round to"
              size="sm"
              className="w-full"
              value={field.places ?? ''}
              onChange={(e) =>
                onChange({
                  ...field,
                  places:
                    e.target.value === '' ? undefined : Number(e.target.value)
                })
              }
            >
              <option value="">As captured</option>
              {PLACES.map((n) => (
                <option key={n} value={n}>
                  {placesLabel(n, field.type)}
                </option>
              ))}
            </Select>
          </label>
        )}
      </div>
      <label className="block">
        <span className={small}>Description</span>
        <input
          aria-label="Description"
          placeholder="Optional"
          className={fieldInputClass}
          value={field.description}
          maxLength={500}
          onChange={(e) => onChange({ ...field, description: e.target.value })}
        />
      </label>
      <div>
        <span className={small}>Shown under</span>
        <div className="inline-flex rounded-control border border-border p-0.5">
          {(['input', 'output'] as const).map((group) => (
            <button
              key={group}
              type="button"
              aria-pressed={field.group === group}
              onClick={() => onChange({ ...field, group })}
              className={`rounded-[2px] px-3 py-0.5 text-xs transition-colors ${field.group === group ? 'bg-text-primary text-bg-surface' : 'text-text-secondary hover:text-text-primary'}`}
            >
              {group === 'input' ? 'Inputs' : 'Outputs'}
            </button>
          ))}
        </div>
      </div>
      <div className="flex flex-wrap gap-1.5">
        <Check
          label="Required"
          checked={field.required === true}
          onChange={(checked) =>
            onChange({ ...field, required: checked || undefined })
          }
        />
        {field.type !== 'id' && (
          <Check
            label="Sortable"
            checked={field.sortable === true}
            onChange={(checked) =>
              onChange({ ...field, sortable: checked || undefined })
            }
          />
        )}
        {portals.length > 0 && (
          <Check
            label="In every portal"
            checked={field.portals === undefined}
            onChange={(checked) =>
              onChange({ ...field, portals: checked ? undefined : [] })
            }
          />
        )}
      </div>
      {portals.length > 0 && field.portals !== undefined && (
        <div>
          <span className={small}>Portals that see it</span>
          <div className="flex flex-wrap gap-1.5">
            {portals.map((portal) => {
              const on = field.portals!.includes(portal.id);
              return (
                <button
                  key={portal.id}
                  type="button"
                  aria-pressed={on}
                  onClick={() =>
                    onChange({
                      ...field,
                      portals: on
                        ? field.portals!.filter((p) => p !== portal.id)
                        : [...field.portals!, portal.id]
                    })
                  }
                  className={`rounded-control border px-2.5 py-0.5 text-xs transition-colors ${on ? 'border-text-primary bg-text-primary text-bg-surface' : 'border-border text-text-secondary hover:bg-bg-elevated'}`}
                >
                  {portal.name}
                </button>
              );
            })}
          </div>
        </div>
      )}
      <div className="space-y-2 border-t border-border pt-3">
        <p className="truncate text-xs text-text-muted">
          {describeSource(field.source)}
        </p>
        <div className="flex items-center gap-2">
          <label className="flex min-w-0 flex-1 items-center gap-2">
            <span className="text-xs text-text-muted">Key</span>
            <input
              aria-label="Key"
              className={`${fieldClassName('sm', 'min-w-0 flex-1')} font-mono text-xs disabled:text-text-muted`}
              value={field.key}
              maxLength={64}
              disabled={keyFixed}
              title={keyFixed ? "A saved column's key can't change" : undefined}
              onChange={(e) => onChange({ ...field, key: e.target.value })}
            />
          </label>
          <button
            type="button"
            onClick={onRemove}
            className="inline-flex shrink-0 items-center gap-1 rounded-control px-1.5 py-1 text-xs text-text-muted transition-colors hover:text-danger"
          >
            <Trash2 size={12} />
            Remove
          </button>
        </div>
      </div>
    </div>
  );
}

export default function ColumnList({
  fields,
  savedKeys,
  portals,
  coverage,
  grain,
  sample,
  open,
  onOpenChange,
  onHover,
  onChange
}: {
  fields: TrackedField[];
  // Saved keys can't be renamed.
  savedKeys: string[];
  portals: ReportPortal[];
  coverage: Map<string, { found: number; of: number }>;
  grain: RecordGrain;
  sample: TraceDetail | null;
  open: string | null;
  onOpenChange: (key: string | null) => void;
  onHover?: (key: string | null) => void;
  onChange: (fields: TrackedField[]) => void;
}) {
  const [dragging, setDragging] = useState<{
    index: number;
    place: ColumnPlace;
  } | null>(null);
  const [over, setOver] = useState<number | null>(null);
  const taken = fields.map((f) => f.key);
  // Keyed by source, which editing doesn't change, so focus survives edits and moves.
  const seen = new Map<string, number>();
  const placed = fields.map((field, index) => {
    const source = JSON.stringify(field.source);
    const n = seen.get(source) ?? 0;
    seen.set(source, n + 1);
    return {
      field,
      index,
      id: `${source}#${n}`,
      place: columnPlace(field, grain, sample)
    };
  });
  const groups = COLUMN_PLACES.map((p) => ({
    ...p,
    columns: placed.filter((c) => c.place === p.place)
  })).filter((g) => g.columns.length > 0);

  const move = (from: number, to: number) => {
    if (from === to) {
      return;
    }
    const next = [...fields];
    next.splice(to, 0, next.splice(from, 1)[0]);
    onChange(next);
  };
  const endDrag = () => {
    setDragging(null);
    setOver(null);
  };
  const added = new Set(
    fields.flatMap((f) => (f.source.kind === 'builtin' ? [f.source.field] : []))
  );

  return (
    // Not overflow-hidden: the add menu hangs below the header.
    <section className="flex min-h-0 flex-col rounded-surface border border-border bg-bg-surface">
      <div className="flex items-center justify-between gap-2 px-4 pb-1 pt-3">
        <h2 className="flex items-baseline gap-2 text-sm font-semibold text-text-primary">
          Columns
          <span className="text-xs font-normal text-text-muted">
            {fields.length} of {MAX_FIELDS}
          </span>
        </h2>
        <Popover
          align="right"
          width="w-64"
          trigger={({ open: menuOpen, toggle }) => (
            <button
              type="button"
              onClick={toggle}
              aria-expanded={menuOpen}
              disabled={fields.length >= MAX_FIELDS}
              className="inline-flex items-center gap-1 rounded-control border border-border px-2.5 py-1 text-xs text-text-secondary transition-colors hover:bg-bg-elevated hover:text-text-primary disabled:opacity-50"
            >
              <Plus size={12} />
              Add
            </button>
          )}
        >
          {(close) => (
            <div className="p-1.5">
              <p className="px-2 pb-1.5 pt-1 text-xs text-text-muted">
                Or click any value in the trace
              </p>
              {BUILTINS.map((b) => {
                const Icon = TYPE_ICONS[b.type];
                return (
                  <MenuItem
                    key={b.field}
                    icon={<Icon size={14} />}
                    hint={b.hint}
                    disabled={added.has(b.field)}
                    onClick={() => {
                      const key = fieldKeyFrom(b.label, taken);
                      onChange([
                        ...fields,
                        {
                          key,
                          label: b.label,
                          description: '',
                          group: 'input',
                          type: b.type,
                          source: { kind: 'builtin', field: b.field }
                        }
                      ]);
                      close();
                    }}
                  >
                    {b.label}
                  </MenuItem>
                );
              })}
            </div>
          )}
        </Popover>
      </div>
      {fields.length === 0 ? (
        <div className="px-4 py-10 text-center">
          <p className="text-sm font-medium text-text-primary">
            No columns yet
          </p>
          <p className="mx-auto mt-1 max-w-60 text-sm text-text-muted">
            Click a value in the trace to add one.
          </p>
        </div>
      ) : (
        <div
          className="min-h-0 flex-1 overflow-y-auto px-2 pb-2"
          onMouseLeave={() => onHover?.(null)}
        >
          {groups.map((group) => (
            <section key={group.place} aria-label={group.label}>
              <h3 className="flex items-baseline gap-1.5 px-2 pb-1 pt-3 text-[11px] font-semibold uppercase tracking-wide text-text-muted">
                {group.label}
                <span className="font-normal normal-case tracking-normal">
                  {group.columns.length}
                </span>
              </h3>
              <ol>
                {group.columns.map(({ field, index, id }, i) => {
                  const Icon = TYPE_ICONS[field.type];
                  const rate = coverage.get(field.key);
                  const shown = rate ? coverageText(rate.found, rate.of) : null;
                  const expanded = open === field.key;
                  const target =
                    over === index &&
                    dragging !== null &&
                    dragging.index !== index;
                  const prev = group.columns[i - 1]?.index;
                  const next = group.columns[i + 1]?.index;
                  return (
                    <li
                      key={id}
                      onMouseEnter={() => onHover?.(field.key)}
                      onDragOver={(e) => {
                        if (dragging?.place !== group.place) {
                          return;
                        }
                        e.preventDefault();
                        setOver(index);
                      }}
                      onDrop={(e) => {
                        e.preventDefault();
                        if (dragging?.place === group.place) {
                          move(dragging.index, index);
                        }
                        endDrag();
                      }}
                      className={`relative rounded-control ${expanded ? 'bg-bg-elevated/50' : ''} ${dragging?.index === index ? 'opacity-40' : ''}`}
                    >
                      {target && (
                        <span
                          aria-hidden
                          className={`absolute inset-x-2 h-0.5 rounded-full bg-accent ${dragging.index > index ? '-top-px' : '-bottom-px'}`}
                        />
                      )}
                      <div
                        draggable
                        onDragStart={(e) => {
                          e.dataTransfer.effectAllowed = 'move';
                          e.dataTransfer.setData('text/plain', field.key);
                          setDragging({ index, place: group.place });
                        }}
                        onDragEnd={endDrag}
                        className="group flex items-center gap-1.5 rounded-control py-1.5 pl-0.5 pr-2 hover:bg-bg-elevated/60"
                      >
                        <button
                          type="button"
                          aria-label={`Reorder ${field.label || 'column'}`}
                          title="Drag, or use the arrow keys"
                          onKeyDown={(e) => {
                            const to =
                              e.key === 'ArrowUp'
                                ? prev
                                : e.key === 'ArrowDown'
                                  ? next
                                  : undefined;
                            if (to !== undefined) {
                              e.preventDefault();
                              move(index, to);
                            }
                          }}
                          className="cursor-grab rounded p-0.5 text-text-muted/60 transition-colors hover:text-text-secondary group-hover:text-text-muted"
                        >
                          <GripVertical size={14} />
                        </button>
                        <button
                          type="button"
                          aria-expanded={expanded}
                          onClick={() =>
                            onOpenChange(expanded ? null : field.key)
                          }
                          className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
                        >
                          <span
                            title={TYPE_LABELS[field.type]}
                            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-control bg-bg-elevated text-text-muted"
                          >
                            <Icon size={13} />
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="flex items-center gap-1">
                              <span className="truncate text-sm font-medium text-text-primary">
                                {field.label || 'Untitled'}
                              </span>
                              {field.required && (
                                <span
                                  title="Required"
                                  className="text-xs text-text-muted"
                                >
                                  *
                                </span>
                              )}
                            </span>
                            <span className="block truncate text-xs text-text-muted">
                              {describeSource(field.source)}
                            </span>
                          </span>
                          {shown && rate && (
                            <span
                              title={`In ${rate.found} of the latest ${rate.of} rows`}
                              className={`shrink-0 text-xs tabular-nums ${rate.found * 2 < rate.of ? 'text-warning' : 'text-text-muted'}`}
                            >
                              {shown}
                            </span>
                          )}
                        </button>
                      </div>
                      {expanded && (
                        <ColumnSettings
                          field={field}
                          keyFixed={savedKeys.includes(field.key)}
                          portals={portals}
                          onChange={(changed) => {
                            onChange(
                              fields.map((f, j) => (j === index ? changed : f))
                            );
                            if (changed.key !== field.key) {
                              onOpenChange(changed.key);
                            }
                          }}
                          onRemove={() => {
                            onChange(fields.filter((_, j) => j !== index));
                            onOpenChange(null);
                          }}
                        />
                      )}
                    </li>
                  );
                })}
              </ol>
            </section>
          ))}
        </div>
      )}
    </section>
  );
}
