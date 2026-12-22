import {
  createContext,
  Fragment,
  useContext,
  useEffect,
  useRef,
  useState
} from 'react';
import {
  BarChart3,
  Braces,
  Check,
  ChevronLeft,
  ChevronRight,
  Database,
  Eye,
  FolderTree,
  Globe,
  Image,
  Layers,
  MessageSquare,
  Plus,
  Sparkles,
  Table2,
  Tag
} from 'lucide-react';

import Button from '@/components/Button';
import Popover from '@/components/Popover';
import Select from '@/components/Select';
import {
  calculationFieldLabel,
  calculationFieldType,
  calculationGrid,
  calculationsOf,
  catalogPlace,
  childSpans,
  descendants,
  itemHasValue,
  jsonLeaves,
  labelCellValue,
  MAX_FIELDS,
  pickedField,
  rowName,
  steadyLabel,
  tableCellSource,
  tableOf,
  tierFields,
  type CalculationRead,
  type GridCalculation,
  type GridLine,
  type PickTable,
  type Seen
} from '@/utils/recordFields';
import type {
  CalculationCatalog,
  CatalogExample,
  FieldSource,
  FieldType,
  RecordGrain,
  TrackedField
} from '@/types/record';
import type { Span, SpanType, TraceDetail } from '@/types/trace';

// Click-to-pick: a sample run where any metadata value, JSON value or table
// cell becomes a field in one click. In child grain, item values read from
// each item ($self and its own steps first); the rest read from the run by span name.

type Pick = (field: TrackedField) => void;

// Keys taken are only known once the column is added.
type PickArgs = Omit<Parameters<typeof pickedField>[0], 'taken'>;

function pickedFields(picks: PickArgs[], fields: TrackedField[]) {
  const taken = fields.map((f) => f.key);
  return picks.map((pick) => {
    const field = pickedField({ ...pick, taken });
    taken.push(field.key);
    return field;
  });
}

export type PickerFocus = { span: number; calculation: string; key?: string };

const PickerContext = createContext<{
  catalog: CalculationCatalog | null;
  focus: PickerFocus | null;
  onShowExample?: (example: PickerFocus & { trace: string }) => void;
  onPickMany?: (fields: TrackedField[]) => void;
  highlight: string | null;
  reveal: string | null;
  pending: Map<string, PickArgs>;
  onPending?: (pick: PickArgs) => void;
}>({
  catalog: null,
  focus: null,
  highlight: null,
  reveal: null,
  pending: new Map()
});

// Lit while its column is hovered or open; scrolled to while open.
function useMarks(source: FieldSource, kept: boolean) {
  const { highlight, reveal, pending, onPending } = useContext(PickerContext);
  const id = JSON.stringify(source);
  return {
    lit: kept && highlight === id,
    revealed: kept && reveal === id,
    pending: pending.has(id),
    onPending
  };
}

function sameSource(a: FieldSource, b: FieldSource) {
  return JSON.stringify(a) === JSON.stringify(b);
}

function display(value: unknown): string {
  if (value === null || value === undefined) {
    return '—';
  }
  if (typeof value === 'object') {
    return (value as { __redacted?: unknown }).__redacted === true
      ? 'Redacted'
      : JSON.stringify(value);
  }
  return String(value);
}

function PickButton({
  label,
  value,
  type,
  muted,
  source,
  group,
  fields,
  onPick
}: {
  label: string;
  value: unknown;
  // Overrides the type inferred from the value.
  type?: FieldType;
  // The value is from another run.
  muted?: boolean;
  source: FieldSource;
  group: TrackedField['group'];
  fields: TrackedField[];
  onPick: Pick;
}) {
  const kept = fields.find((f) => sameSource(f.source, source));
  const marks = useMarks(source, !!kept);
  return (
    <button
      type="button"
      disabled={!!kept}
      aria-pressed={marks.pending || undefined}
      title={
        kept
          ? `Kept as ${kept.label}`
          : `Add "${label}" as a column${muted ? ' (this value is from another trace)' : ''}`
      }
      data-highlight={marks.lit || undefined}
      data-reveal={marks.revealed || undefined}
      onClick={(e) => {
        const pick = { label, value, source, group, type };
        if (e.shiftKey && marks.onPending) {
          marks.onPending(pick);
          return;
        }
        onPick(pickedFields([pick], fields)[0]);
      }}
      className={`group/pick inline-flex max-w-full items-center gap-1.5 rounded-control px-1.5 py-0.5 text-left text-xs transition-colors ${
        kept
          ? `bg-success-muted text-success ${marks.lit ? 'ring-2 ring-accent' : ''}`
          : marks.pending
            ? 'bg-accent text-accent-contrast'
            : `${muted ? 'italic text-text-muted' : 'text-text-primary'} ring-1 ring-transparent hover:bg-bg-elevated hover:ring-border-strong`
      }`}
    >
      {kept || marks.pending ? (
        <Check size={11} className="shrink-0" />
      ) : (
        <Plus
          size={11}
          className="shrink-0 text-text-muted opacity-0 group-hover/pick:opacity-100"
        />
      )}
      <span className="truncate">{display(value)}</span>
    </button>
  );
}

function ValueRow({
  name,
  mono,
  label,
  value,
  source,
  group,
  fields,
  onPick
}: {
  // A metadata key or JSON pointer.
  name: string;
  mono?: boolean;
  label: string;
  value: unknown;
  source: FieldSource;
  group: TrackedField['group'];
  fields: TrackedField[];
  onPick: Pick;
}) {
  const kept = fields.find((f) => sameSource(f.source, source));
  const marks = useMarks(source, !!kept);
  return (
    <button
      type="button"
      disabled={!!kept}
      aria-pressed={marks.pending || undefined}
      title={kept ? `Kept as ${kept.label}` : `Add "${label}" as a column`}
      data-highlight={marks.lit || undefined}
      data-reveal={marks.revealed || undefined}
      onClick={(e) => {
        const pick = { label, value, source, group };
        if (e.shiftKey && marks.onPending) {
          marks.onPending(pick);
          return;
        }
        onPick(pickedFields([pick], fields)[0]);
      }}
      className={`group/row grid w-full grid-cols-[minmax(7rem,38%)_1fr_auto] items-center gap-3 rounded-control px-2.5 py-1.5 text-left transition-colors ${
        kept
          ? `bg-success-muted/60 ${marks.lit ? 'ring-2 ring-accent' : ''}`
          : marks.pending
            ? 'bg-accent/20'
            : 'hover:bg-bg-elevated'
      }`}
    >
      <span
        className={`truncate text-xs text-text-muted ${mono ? 'font-mono text-[11px]' : ''}`}
      >
        {name}
      </span>
      <span
        className={`truncate text-sm ${kept ? 'text-success' : 'text-text-primary'}`}
      >
        {display(value)}
      </span>
      {kept ? (
        <span className="inline-flex items-center gap-1 text-xs text-success">
          <Check size={12} />
          {kept.label}
        </span>
      ) : (
        <span className="inline-flex items-center gap-1 rounded-control border border-border px-2 py-0.5 text-[11px] text-text-secondary opacity-0 transition-opacity group-hover/row:opacity-100">
          <Plus size={11} />
          Add
        </span>
      )}
    </button>
  );
}

const SPAN_ICONS: Record<SpanType, React.ComponentType<{ size?: number }>> = {
  json: Braces,
  table: Table2,
  http: Globe,
  llm: Sparkles,
  db: Database,
  message: MessageSquare,
  image: Image,
  chart: BarChart3,
  group: FolderTree
};

function StepCard({
  span,
  title,
  note,
  children
}: {
  span?: Span;
  title: React.ReactNode;
  note?: React.ReactNode;
  children: React.ReactNode;
}) {
  const Icon = span ? SPAN_ICONS[span.type] : Tag;
  return (
    <section className="card">
      <h3 className="flex items-center gap-2 border-b border-border/70 px-3 py-2 text-sm font-medium text-text-primary">
        <span className="text-text-muted">
          <Icon size={14} />
        </span>
        <span className="min-w-0 truncate">{title}</span>
        {note}
      </h3>
      <div className="p-1.5">{children}</div>
    </section>
  );
}

function TableGrid({
  span,
  from,
  table,
  group,
  fields,
  onPick
}: {
  span: string;
  from: 'output' | 'input';
  table: PickTable;
  group: TrackedField['group'];
  fields: TrackedField[];
  onPick: Pick;
}) {
  const width = table.columns.length;
  return (
    <div className="overflow-x-auto rounded-control border border-border/70">
      <table className="w-full text-xs">
        <thead className="bg-bg-elevated/60 text-text-muted">
          <tr>
            {table.columns.map((c, i) => (
              <th key={i} className="px-2.5 py-1.5 text-left font-medium">
                {c}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {table.sections.map((section, s) => (
            <Fragment key={s}>
              {section.title && table.sections.length > 1 && (
                <tr className="border-t border-border bg-bg-elevated/50">
                  <td
                    colSpan={width}
                    className="px-2 py-1 text-[11px] font-medium text-text-muted"
                  >
                    {section.title}
                  </td>
                </tr>
              )}
              {section.rows.map((row, r) => {
                const name = rowName(table, s, r);
                const labelValue = labelCellValue(table, s, r);
                const cells = row.filter((cell) => cell.column < width);
                const end = cells.length
                  ? Math.min(
                      width,
                      cells[cells.length - 1].column +
                        cells[cells.length - 1].span
                    )
                  : 0;
                return (
                  <tr key={r} className="border-t border-border">
                    {cells.map((cell) => (
                      <td
                        key={cell.column}
                        colSpan={
                          cell.span > 1
                            ? Math.min(cell.span, width - cell.column)
                            : undefined
                        }
                        className="px-1 py-1"
                      >
                        {cell.column === 0 ? (
                          labelValue !== null ? (
                            <span className="inline-flex max-w-full items-center gap-1">
                              <span className="shrink-0 px-1.5 text-text-secondary">
                                {name}
                              </span>
                              <PickButton
                                label={name}
                                value={labelValue}
                                source={tableCellSource(
                                  span,
                                  from,
                                  table,
                                  s,
                                  r,
                                  1
                                )}
                                group={group}
                                fields={fields}
                                onPick={onPick}
                              />
                            </span>
                          ) : (
                            <span className="px-1.5 text-text-secondary">
                              {display(cell.value)}
                            </span>
                          )
                        ) : (
                          <PickButton
                            label={
                              name
                                ? labelValue !== null
                                  ? `${name} ${table.columns[cell.column]}`
                                  : name
                                : table.columns[cell.column]
                            }
                            value={cell.value}
                            source={tableCellSource(
                              span,
                              from,
                              table,
                              s,
                              r,
                              cell.column
                            )}
                            group={group}
                            fields={fields}
                            onPick={onPick}
                          />
                        )}
                      </td>
                    ))}
                    {end < width && <td colSpan={width - end} />}
                  </tr>
                );
              })}
            </Fragment>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// Calculation lines and inputs, picked by key rather than row label. A pick
// always names its calculation, since items and runs can carry different ones.
// Keys other recent runs had but this item lacks are listed muted, with a link
// to a run that has them.
const READS = ['value', 'quantity', 'rate'] as const;

function percent({ count, of }: Seen): string {
  const p = (count / of) * 100;
  return p > 0 && p < 1 ? '<1%' : `${Math.round(p)}%`;
}

function KeyNotes({
  name,
  what,
  seen,
  here,
  example,
  calculation,
  showKey
}: {
  name: string;
  what: string;
  seen: Seen | null;
  here: boolean;
  example: CatalogExample | null;
  calculation: string;
  showKey?: string;
}) {
  const { catalog, onShowExample } = useContext(PickerContext);
  if (!seen && here) {
    return null;
  }
  return (
    <span className="inline-flex shrink-0 items-center gap-1">
      {seen && seen.count < seen.of && (
        <span
          title={`In ${seen.count} of the ${seen.of} ${what} in the latest ${catalog?.traces ?? ''} traces`}
          className="rounded-control bg-bg-elevated px-1.5 py-px text-[10px] tabular-nums text-text-muted"
        >
          {percent(seen)}
        </span>
      )}
      {!here && example && onShowExample && (
        <button
          type="button"
          onClick={() =>
            onShowExample({
              ...example,
              calculation,
              ...(showKey !== undefined && { key: showKey })
            })
          }
          aria-label={`Show a trace with "${name}"`}
          title="Load a trace that has it"
          className="inline-flex items-center gap-0.5 rounded-control px-1.5 py-px text-[10px] text-accent hover:bg-accent/10"
        >
          <Eye size={10} />
          Show one
        </button>
      )}
    </span>
  );
}

// Adds a column per tier recent runs had.
function TierMenu(props: {
  calculation: GridCalculation;
  base: GridLine;
  span: string;
  from: 'output' | 'input';
  group: TrackedField['group'];
  fields: TrackedField[];
}) {
  const { onPickMany } = useContext(PickerContext);
  const { tiers } = props.base;
  if (!onPickMany) {
    return null;
  }
  return (
    <Popover
      width="w-72"
      trigger={({ open, toggle }) => (
        <button
          type="button"
          onClick={toggle}
          aria-expanded={open}
          aria-label={`Add a column per tier of "${steadyLabel(props.base.label)}"`}
          className="inline-flex shrink-0 items-center gap-1 rounded-control border border-border px-1.5 py-px text-[10px] text-text-secondary transition-colors hover:bg-bg-elevated hover:text-text-primary"
        >
          <Layers size={10} />
          {tiers.length} {tiers.length === 1 ? 'tier' : 'tiers'}
        </button>
      )}
    >
      {(close) => (
        <TierForm
          {...props}
          onAdd={(made) => {
            onPickMany(made);
            close();
          }}
        />
      )}
    </Popover>
  );
}

function TierForm({
  calculation,
  base,
  span,
  from,
  group,
  fields,
  onAdd
}: {
  calculation: GridCalculation;
  base: GridLine;
  span: string;
  from: 'output' | 'input';
  group: TrackedField['group'];
  fields: TrackedField[];
  onAdd: (made: TrackedField[]) => void;
}) {
  const { tiers } = base;
  const offered = READS.filter((read) =>
    calculation.lines.some(
      (l) => l.tierOf === base.key && l.values.some((v) => v.read === read)
    )
  );
  const [reads, setReads] = useState<CalculationRead[]>(offered);
  const made = tierFields({
    calculation,
    base,
    reads,
    span,
    from,
    group,
    fields
  });
  const room = MAX_FIELDS - fields.length;
  const toggle = (read: CalculationRead) =>
    setReads((on) =>
      on.includes(read)
        ? on.filter((r) => r !== read)
        : READS.filter((r) => r === read || on.includes(r))
    );
  return (
    <div className="space-y-3 p-3">
      <div>
        <p className="text-sm font-medium text-text-primary">
          Add a column per tier
        </p>
        <p className="mt-0.5 text-xs text-text-muted">
          Traces have had up to {tiers.length}{' '}
          {tiers.length === 1 ? 'tier' : 'tiers'} of &ldquo;
          {steadyLabel(base.label)}&rdquo;. One with fewer leaves the rest
          empty.
        </p>
      </div>
      <div className="space-y-1">
        {offered.map((read) => (
          <label
            key={read}
            className="flex cursor-pointer items-center gap-2 text-sm text-text-primary"
          >
            <input
              type="checkbox"
              checked={reads.includes(read)}
              onChange={() => toggle(read)}
            />
            Each tier&apos;s {read === 'value' ? 'amount' : read}
          </label>
        ))}
      </div>
      {made.length > 0 && (
        <p className="text-xs text-text-muted">
          {made
            .slice(0, 3)
            .map((f) => f.label)
            .join(', ')}
          {made.length > 3 && `, and ${made.length - 3} more`}
        </p>
      )}
      {made.length > room && (
        <p className="text-xs text-warning">
          Only {room} more {room === 1 ? 'column fits' : 'columns fit'} (at most{' '}
          {MAX_FIELDS}).
        </p>
      )}
      <Button
        size="sm"
        className="w-full"
        disabled={made.length === 0 || made.length > room}
        onClick={() => onAdd(made)}
      >
        {reads.length === 0
          ? 'Choose what to add'
          : made.length === 0
            ? 'Already kept'
            : `Add ${made.length} ${made.length === 1 ? 'column' : 'columns'}`}
      </Button>
    </div>
  );
}

function CalculationGrid({
  span,
  spanOrder,
  from,
  calculations,
  group,
  fields,
  onPick
}: {
  span: string;
  spanOrder: number | null;
  from: 'output' | 'input';
  calculations: GridCalculation[];
  group: TrackedField['group'];
  fields: TrackedField[];
  onPick: Pick;
}) {
  const { focus, onPickMany } = useContext(PickerContext);
  const focused = (calculation: string, key?: string) =>
    focus !== null &&
    spanOrder === focus.span &&
    focus.calculation === calculation &&
    focus.key === key;
  return (
    <div className="space-y-2">
      {calculations.map((calc) => {
        const base: FieldSource = {
          kind: 'calculation',
          span,
          ...(from === 'input' && { from }),
          calculation: calc.key
        };
        const title = calc.title ?? calc.key;
        return (
          <div
            key={calc.key}
            className={`overflow-x-auto rounded-control border border-border/70 ${calc.here ? '' : 'border-dashed'}`}
          >
            <table className="w-full text-xs">
              <thead className="bg-bg-elevated/60 text-text-muted">
                <tr>
                  <th className="px-2.5 py-1.5 text-left font-medium">
                    <span className="flex items-center gap-1.5">
                      <span
                        className={`${calc.here ? '' : 'text-text-muted/80'} ${focused(calc.key) ? 'rounded bg-accent/10 px-1 text-text-primary' : ''}`}
                        data-focus={focused(calc.key) || undefined}
                      >
                        {title}
                      </span>
                      <KeyNotes
                        name={title}
                        what="steps here with calculations"
                        seen={calc.seen}
                        here={calc.here}
                        example={calc.example}
                        calculation={calc.key}
                      />
                    </span>
                  </th>
                  <th className="px-2.5 py-1.5 text-left font-medium">Value</th>
                  <th className="px-2.5 py-1.5 text-left font-medium">
                    Quantity
                  </th>
                  <th className="px-2.5 py-1.5 text-left font-medium">Rate</th>
                </tr>
              </thead>
              <tbody>
                {calc.inputs.map((input) => (
                  <tr
                    key={`input-${input.key}`}
                    data-focus={focused(calc.key, input.key) || undefined}
                    className={`border-t border-border ${focused(calc.key, input.key) ? 'bg-accent/10' : ''}`}
                  >
                    <td className="px-2.5 py-1 text-text-muted">
                      <span className="flex items-center gap-1.5">
                        <span className={input.here ? '' : 'italic'}>
                          {input.label}
                        </span>
                        <KeyNotes
                          name={input.label}
                          what={`"${title}" calculations`}
                          seen={input.seen}
                          here={input.here}
                          example={input.example}
                          calculation={calc.key}
                          showKey={input.key}
                        />
                      </span>
                    </td>
                    <td className="px-1 py-1" colSpan={3}>
                      <PickButton
                        label={steadyLabel(input.label)}
                        value={input.value}
                        muted={!input.here}
                        source={{ ...base, input: input.key }}
                        group={group}
                        fields={fields}
                        onPick={onPick}
                      />
                    </td>
                  </tr>
                ))}
                {calc.lines.map((line) => {
                  // The label adds every value not kept yet.
                  const reads = READS.flatMap((read) => {
                    const found = line.values.find((v) => v.read === read);
                    if (!found) {
                      return [];
                    }
                    const source: FieldSource = {
                      ...base,
                      line: line.key,
                      ...(read !== 'value' && { value: read })
                    };
                    return [
                      {
                        read,
                        pick: {
                          label: calculationFieldLabel(line.label, read),
                          value: found.value,
                          type: calculationFieldType(
                            read,
                            line.money,
                            found.value
                          ),
                          source,
                          group
                        }
                      }
                    ];
                  });
                  const unkept = reads.filter(
                    ({ pick }) =>
                      !fields.some((f) => sameSource(f.source, pick.source))
                  );
                  return (
                    <tr
                      key={line.key}
                      data-focus={focused(calc.key, line.key) || undefined}
                      className={`group/line border-t ${line.tierOf ? 'border-border/40' : 'border-border'} ${focused(calc.key, line.key) ? 'bg-accent/10' : ''}`}
                    >
                      <td
                        className={`py-1 pr-2.5 ${line.tierOf ? 'pl-6' : 'pl-2.5'}`}
                      >
                        <span className="flex items-center gap-1.5">
                          <span
                            title={line.key}
                            className={`min-w-0 ${line.here ? 'text-text-secondary' : 'italic text-text-muted'}`}
                          >
                            {line.label}
                          </span>
                          {onPickMany &&
                            unkept.length > 1 &&
                            unkept.length <= MAX_FIELDS - fields.length && (
                              <button
                                type="button"
                                aria-label={`Add ${unkept.length} columns from "${steadyLabel(line.label)}"`}
                                title={unkept
                                  .map(({ pick }) => pick.label)
                                  .join(', ')}
                                onClick={() =>
                                  onPickMany(
                                    pickedFields(
                                      unkept.map(({ pick }) => pick),
                                      fields
                                    )
                                  )
                                }
                                className="inline-flex shrink-0 items-center gap-0.5 rounded-control border border-border px-1.5 py-px text-[10px] text-text-secondary opacity-0 transition-opacity hover:bg-bg-elevated hover:text-text-primary focus-visible:opacity-100 group-hover/line:opacity-100"
                              >
                                <Plus size={10} />
                                {unkept.length}
                              </button>
                            )}
                          <KeyNotes
                            name={line.label}
                            what={`"${title}" calculations`}
                            seen={line.seen}
                            here={line.here}
                            example={line.example}
                            calculation={calc.key}
                            showKey={line.key}
                          />
                          {line.tiers.length > 0 && (
                            <TierMenu
                              calculation={calc}
                              base={line}
                              span={span}
                              from={from}
                              group={group}
                              fields={fields}
                            />
                          )}
                        </span>
                      </td>
                      {READS.map((read) => {
                        const cell = reads.find((r) => r.read === read);
                        return (
                          <td key={read} className="px-1 py-1">
                            {cell && (
                              <PickButton
                                {...cell.pick}
                                muted={!line.here}
                                fields={fields}
                                onPick={onPick}
                              />
                            )}
                          </td>
                        );
                      })}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        );
      })}
    </div>
  );
}

function SpanValues({
  span,
  readAs,
  read = true,
  group,
  fields,
  onPick
}: {
  span: Span;
  // '$self' for an item.
  readAs: string;
  // False when an earlier span of the same name shadows this one.
  read?: boolean;
  group: TrackedField['group'];
  fields: TrackedField[];
  onPick: Pick;
}) {
  const { catalog: known } = useContext(PickerContext);
  const catalog = read ? known : null;
  type Part = {
    from: 'output' | 'input';
    table: PickTable | null;
    calculations?: GridCalculation[];
    leaves: ReturnType<typeof jsonLeaves>;
  };
  const parts = (['output', 'input'] as const).flatMap((from): Part[] => {
    const data = span[from];
    const own = calculationsOf(data);
    const place = catalogPlace(catalog, readAs, from);
    // A side with nothing on it here may have calculations in other runs.
    if (own || (place && (data === null || data === undefined))) {
      return [
        {
          from,
          table: null,
          calculations: calculationGrid(own, place),
          leaves: []
        }
      ];
    }
    const table = tableOf(data);
    if (table) {
      return [{ from, table, leaves: [] }];
    }
    const leaves = jsonLeaves(data);
    return leaves.length > 0 ? [{ from, table: null, leaves }] : [];
  });
  if (parts.length === 0) {
    return (
      <p className="px-2.5 py-1.5 text-xs text-text-muted">
        Nothing here to keep as a column.
      </p>
    );
  }
  return (
    <div className="space-y-2">
      {parts.map(({ from, table, calculations, leaves }) => (
        <div key={from} className="space-y-0.5">
          {parts.length > 1 && (
            <p className="px-2.5 pb-0.5 pt-1 text-[11px] font-medium text-text-muted">
              {from === 'input' ? 'Input' : 'Output'}
            </p>
          )}
          {calculations ? (
            <div className="p-1">
              <CalculationGrid
                span={readAs}
                spanOrder={span.order}
                from={from}
                calculations={calculations}
                group={group}
                fields={fields}
                onPick={onPick}
              />
            </div>
          ) : table ? (
            <div className="p-1">
              <TableGrid
                span={readAs}
                from={from}
                table={table}
                group={group}
                fields={fields}
                onPick={onPick}
              />
            </div>
          ) : (
            leaves.map((leaf) => (
              <ValueRow
                key={leaf.pointer}
                name={leaf.pointer}
                mono
                label={leaf.pointer
                  .split('/')
                  .pop()!
                  .replace(/~1/g, '/')
                  .replace(/~0/g, '~')}
                value={leaf.value}
                source={{
                  kind: 'json',
                  span: readAs,
                  ...(from === 'input' && { from }),
                  path: leaf.pointer
                }}
                group={group}
                fields={fields}
                onPick={onPick}
              />
            ))
          )}
        </div>
      ))}
    </div>
  );
}

function firstOfEachName(spans: Span[]): number[] {
  const first = new Map<string, number>();
  for (const span of spans) {
    const had = first.get(span.name);
    if (had === undefined || span.order < had) {
      first.set(span.name, span.order);
    }
  }
  return [...first.values()];
}

function ItemStepper({
  items,
  index,
  onChange
}: {
  items: Span[];
  index: number;
  onChange: (index: number) => void;
}) {
  const nav =
    'rounded-control p-1 text-text-muted transition-colors hover:bg-bg-elevated hover:text-text-primary disabled:opacity-30 disabled:hover:bg-transparent';
  return (
    <div className="flex min-w-0 items-center gap-1">
      <button
        type="button"
        aria-label="Previous item"
        disabled={index === 0}
        onClick={() => onChange(index - 1)}
        className={nav}
      >
        <ChevronLeft size={14} />
      </button>
      <Select
        aria-label="Item"
        size="sm"
        className="min-w-0 max-w-64"
        value={index}
        onChange={(e) => onChange(Number(e.target.value))}
      >
        {items.map((item, i) => (
          <option key={item.order} value={i}>
            {i + 1} of {items.length}: {item.name}
          </option>
        ))}
      </Select>
      <button
        type="button"
        aria-label="Next item"
        disabled={index === items.length - 1}
        onClick={() => onChange(index + 1)}
        className={nav}
      >
        <ChevronRight size={14} />
      </button>
    </div>
  );
}

export default function TracePicker({
  trace,
  grain,
  fields,
  onPick,
  onPickMany,
  catalog = null,
  focus = null,
  onShowExample,
  highlight = null,
  reveal = null
}: {
  trace: TraceDetail;
  grain: RecordGrain;
  fields: TrackedField[];
  onPick: Pick;
  onPickMany?: (fields: TrackedField[]) => void;
  // The column hovered or open.
  highlight?: TrackedField | null;
  reveal?: TrackedField | null;
  catalog?: CalculationCatalog | null;
  focus?: PickerFocus | null;
  onShowExample?: (example: PickerFocus & { trace: string }) => void;
}) {
  const items = childSpans(trace, grain);
  const [index, setIndex] = useState(() => {
    if (!focus) {
      return 0;
    }
    const at = items.findIndex(
      (item) =>
        item.order === focus.span ||
        descendants(trace, item.order).some((s) => s.order === focus.span)
    );
    return Math.max(at, 0);
  });
  const item = items[Math.min(index, items.length - 1)];
  // Shift-clicked values, keyed by source.
  const [pending, setPending] = useState<Map<string, PickArgs>>(new Map());
  const togglePending = (pick: PickArgs) =>
    setPending((had) => {
      const next = new Map(had);
      const id = JSON.stringify(pick.source);
      if (!next.delete(id)) {
        next.set(id, pick);
      }
      return next;
    });
  const itemSteps = item
    ? descendants(trace, item.order).filter((s) => s.type !== 'group')
    : [];
  const inItems = new Set(
    items.flatMap((it) => [
      it.order,
      ...descendants(trace, it.order).map((s) => s.order)
    ])
  );
  const runSpans = trace.spans.filter(
    (s) => s.type !== 'group' && !inItems.has(s.order)
  );
  // Duplicate names read the first span (within the item first).
  const counts = new Map<string, number>();
  for (const s of trace.spans) {
    counts.set(s.name, (counts.get(s.name) ?? 0) + 1);
  }
  const read = new Set([
    ...(item ? firstOfEachName([item, ...descendants(trace, item.order)]) : []),
    ...firstOfEachName(trace.spans.filter((s) => !inItems.has(s.order)))
  ]);
  const metadata = Object.entries(trace.metadata ?? {});
  const inSomeItem = new Set(
    trace.spans.filter((s) => inItems.has(s.order)).map((s) => s.name)
  );
  const shown = new Set([...itemSteps, ...runSpans].map((s) => s.name));
  const elsewhere = (catalog?.places ?? []).filter((place) =>
    place.span === '$self'
      ? grain.kind === 'child' && !item
      : !shown.has(place.span)
  );

  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (focus) {
      root.current
        ?.querySelector('[data-focus]')
        ?.scrollIntoView?.({ block: 'center', behavior: 'smooth' });
    }
  }, [focus]);

  const revealId =
    reveal && reveal.source.kind !== 'builtin'
      ? JSON.stringify(reveal.source)
      : null;
  const shownIndex = item ? items.indexOf(item) : 0;
  useEffect(() => {
    if (revealId) {
      root.current
        ?.querySelector('[data-reveal]')
        ?.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' });
    }
  }, [revealId, shownIndex]);
  // Distance to the next item that has the open column's value, wrapping.
  const missing =
    !!reveal && !!item && !itemHasValue(reveal, trace, grain, item);
  const nextWith = missing
    ? items.findIndex(
        (_, i) =>
          i > 0 &&
          itemHasValue(
            reveal,
            trace,
            grain,
            items[(shownIndex + i) % items.length]
          )
      )
    : -1;
  const picks = [...pending.values()].filter(
    (pick) => !fields.some((f) => sameSource(f.source, pick.source))
  );
  const room = MAX_FIELDS - fields.length;

  return (
    <PickerContext.Provider
      value={{
        catalog,
        focus,
        onShowExample,
        onPickMany,
        highlight: highlight ? JSON.stringify(highlight.source) : null,
        reveal: revealId,
        pending,
        onPending: onPickMany ? togglePending : undefined
      }}
    >
      <div ref={root} className="space-y-3">
        {missing && (
          <p className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-control bg-warning-muted px-3 py-2 text-sm text-warning">
            <span>&ldquo;{reveal.label}&rdquo; isn&apos;t in this item.</span>
            {nextWith > 0 && (
              <button
                type="button"
                onClick={() => setIndex((shownIndex + nextWith) % items.length)}
                className="font-medium underline underline-offset-2"
              >
                Find an item that has it
              </button>
            )}
          </p>
        )}
        {metadata.length > 0 && (
          <StepCard title="Metadata">
            {metadata.map(([key, value]) => (
              <ValueRow
                key={key}
                name={key}
                label={key}
                value={value}
                source={{ kind: 'metadata', key }}
                group="input"
                fields={fields}
                onPick={onPick}
              />
            ))}
          </StepCard>
        )}

        {item && (
          <section className="rounded-control border border-accent/40 bg-accent/[0.04] p-2">
            <div className="flex flex-wrap items-center justify-between gap-2 px-1.5 pb-2 pt-1">
              <h3 className="flex items-center gap-2 text-sm font-medium text-text-primary">
                <Layers size={14} className="text-accent" />
                Each item
              </h3>
              <div className="flex min-w-0 items-center gap-2">
                {items.length > 1 && (
                  <ItemStepper
                    items={items}
                    index={items.indexOf(item)}
                    onChange={setIndex}
                  />
                )}
                <PickButton
                  label="Name"
                  value={item.name}
                  source={{ kind: 'span_name', span: '$self' }}
                  group="output"
                  fields={fields}
                  onPick={onPick}
                />
              </div>
            </div>
            <div className="space-y-2">
              <StepCard span={item} title={item.name}>
                <SpanValues
                  key={item.order}
                  span={item}
                  readAs="$self"
                  group="output"
                  fields={fields}
                  onPick={onPick}
                />
              </StepCard>
              {itemSteps.map((step) => (
                <StepCard key={step.id} span={step} title={step.name}>
                  <SpanValues
                    span={step}
                    readAs={step.name}
                    read={read.has(step.order)}
                    group="output"
                    fields={fields}
                    onPick={onPick}
                  />
                </StepCard>
              ))}
            </div>
          </section>
        )}
        {grain.kind === 'child' && !item && (
          <p className="rounded-control bg-warning-muted px-3 py-2 text-sm text-warning">
            This trace has no items under &ldquo;{grain.groupSpan}&rdquo;, so it
            makes one row with the item columns empty.
          </p>
        )}

        {runSpans.map((span) => (
          <StepCard
            key={span.id}
            span={span}
            title={span.name}
            note={
              (counts.get(span.name) ?? 0) > 1 && (
                <span className="ml-auto shrink-0 text-xs font-normal text-warning">
                  {counts.get(span.name)} steps have this name; the first is
                  read
                </span>
              )
            }
          >
            <SpanValues
              span={span}
              readAs={span.name}
              read={read.has(span.order)}
              group="input"
              fields={fields}
              onPick={onPick}
            />
          </StepCard>
        ))}

        {elsewhere.map((place) => (
          <StepCard
            key={`${place.from}:${place.span}`}
            title={place.span === '$self' ? 'Each item' : place.span}
            note={
              <span className="ml-auto shrink-0 text-xs font-normal text-text-muted">
                {inSomeItem.has(place.span)
                  ? 'Not in this item'
                  : 'Not in this trace'}{' '}
                &middot; in recent traces
              </span>
            }
          >
            <div className="p-1">
              <CalculationGrid
                span={place.span}
                spanOrder={null}
                from={place.from}
                calculations={calculationGrid(null, place)}
                group={
                  place.span === '$self' || inSomeItem.has(place.span)
                    ? 'output'
                    : 'input'
                }
                fields={fields}
                onPick={onPick}
              />
            </div>
          </StepCard>
        ))}

        {picks.length > 0 && onPickMany && (
          <div className="sticky bottom-3 z-10 flex flex-wrap items-center justify-between gap-2 rounded-control bg-text-primary py-1.5 pl-4 pr-1.5 text-bg-surface shadow-lg">
            <span className="text-sm">
              {picks.length} {picks.length === 1 ? 'value' : 'values'} picked
              {picks.length > room &&
                ` · only ${room} more ${room === 1 ? 'column fits' : 'columns fit'}`}
            </span>
            <span className="flex gap-1">
              <button
                type="button"
                onClick={() => setPending(new Map())}
                className="rounded-control px-3 py-1 text-sm hover:bg-bg-surface/15"
              >
                Clear
              </button>
              <button
                type="button"
                disabled={picks.length > room}
                onClick={() => {
                  onPickMany(pickedFields(picks, fields));
                  setPending(new Map());
                }}
                className="rounded-control bg-bg-surface px-3 py-1 text-sm font-medium text-text-primary disabled:opacity-50"
              >
                Add as columns
              </button>
            </span>
          </div>
        )}
      </div>
    </PickerContext.Provider>
  );
}
