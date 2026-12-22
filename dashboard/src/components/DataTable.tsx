import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Ban,
  Calculator,
  Check,
  Copy,
  Minus,
  Scale,
  X
} from 'lucide-react';
import {
  formatMoney,
  formatPercent,
  formatQuantity,
  isCalculationSide,
  readDecimal,
  Decimal,
  type CalculationSide,
  type CheckStatus,
  type DrawnCheck
} from 'calc';

import CodeBlock from './CodeBlock';
import ChartBlock from './ChartBlock';
import { Tooltip } from './Tooltip';
import { isRedacted, jsonWithRedacted, linkifyText } from '@/utils/format';
import { isChartGroup } from '@/utils/chart';
import { copySelectedTables } from '@/utils/tableCopy';
import { calculationProblems, calculationTables } from '@/utils/calculations';
import { useIsPortalContext } from '@/contexts/TeamContext';

type TableHighlight = 'danger' | 'warn' | 'success' | 'info' | 'muted';

// Set on a column, or on one typed cell.
type CellFormat = {
  format?: 'money' | 'number' | 'percent' | 'integer' | 'text';
  currency?: string;
  unit?: string;
  places?: number;
};

type SignHighlight = Partial<
  Record<'positive' | 'negative' | 'zero', TableHighlight>
>;

type TableColumn =
  | string
  | ({
      label: string;
      span?: number;
      highlight?: TableHighlight;
      signHighlight?: SignHighlight;
    } & CellFormat);

type TableCellSpan = { __cellSpan: true; span: number; value: unknown };

type TypedCell = CellFormat & { __cell: true; value: unknown; span?: number };

// Until projects get a locale setting, everything reads as en-AU.
const LOCALE = 'en-AU';

type TableSummaryStat = {
  text: string;
  highlight?: TableHighlight;
};

type TableSection = {
  title?: string;
  rows: unknown[][];
  rowHighlights?: (TableHighlight | null)[];
  cellHighlights?: (TableHighlight | null)[][];
  rowChecks?: (DrawnCheck | null)[];
  summary?: TableSummaryStat[];
};

type TableData = {
  title?: string;
  columns: TableColumn[];
  sections?: TableSection[];
  // Legacy flat shape, from data stored before normalisation.
  rows?: unknown[][];
  rowHighlights?: (TableHighlight | null)[];
  cellHighlights?: (TableHighlight | null)[][];
  summary?: TableSummaryStat[];
};

function isCellSpan(cell: unknown): cell is TableCellSpan {
  return typeof cell === 'object' && cell !== null && '__cellSpan' in cell;
}

function isTypedCell(cell: unknown): cell is TypedCell {
  return typeof cell === 'object' && cell !== null && '__cell' in cell;
}

// With no format named, a currency means money and a unit or places mean a
// number. Undefined when the value is shown as written.
function numberFormat(format: CellFormat):
  | {
      kind: 'money' | 'number' | 'percent' | 'integer';
      places: number;
      percent: boolean;
    }
  | undefined {
  const kind =
    format.format ??
    (format.currency
      ? 'money'
      : format.unit !== undefined || format.places !== undefined
        ? 'number'
        : undefined);
  if (kind === undefined || kind === 'text') {
    return undefined;
  }
  return {
    kind,
    places: kind === 'integer' ? 0 : (format.places ?? 2),
    percent:
      kind === 'percent' ||
      (format.unit === '%' && !(kind === 'money' && format.currency))
  };
}

function formatCell(value: unknown, format: CellFormat): string {
  const shown = numberFormat(format);
  const d = shown ? readDecimal(value) : null;
  if (!shown || !d) {
    return String(value ?? '-');
  }
  switch (shown.kind) {
    case 'money':
      return format.currency
        ? formatMoney(d, format.currency, shown.places, LOCALE)
        : formatQuantity(d, format.unit, shown.places, LOCALE);
    case 'percent':
      return formatPercent(d, shown.places, LOCALE);
    default:
      return formatQuantity(d, format.unit, shown.places, LOCALE);
  }
}

// Rounded as displayed, so -0.004 shown as -$0.00 takes the zero highlight.
function shownDecimal(d: Decimal, format: CellFormat): Decimal {
  const shown = numberFormat(format);
  if (!shown) {
    return d;
  }
  return (shown.percent ? d.times(100) : d).toDecimalPlaces(
    shown.places,
    Decimal.ROUND_HALF_UP
  );
}

function readCell(
  cell: unknown,
  column: ResolvedColumn | undefined
): { text: string | null; span: number; sign: TableHighlight | null } {
  const span =
    isCellSpan(cell) || isTypedCell(cell)
      ? (cell.span ?? 1)
      : (column?.span ?? 1);
  const value = isCellSpan(cell) || isTypedCell(cell) ? cell.value : cell;
  if (isRedacted(value)) {
    return { text: null, span, sign: null };
  }
  const pad =
    !isTypedCell(cell) && typeof value === 'number' ? column?.pad : undefined;
  const format: CellFormat = isTypedCell(cell)
    ? cell
    : pad !== undefined
      ? { format: 'number', places: pad }
      : (column?.format ?? {});
  // Padded with Intl, as formatQuantity drops trailing zeros.
  const text =
    pad !== undefined && typeof value === 'number'
      ? value.toLocaleString(LOCALE, {
          minimumFractionDigits: pad,
          maximumFractionDigits: pad
        })
      : formatCell(value, format);
  let sign: TableHighlight | null = null;
  const raw = column?.signHighlight ? readDecimal(value) : null;
  const d = raw && shownDecimal(raw, format);
  if (d && column?.signHighlight) {
    sign =
      (d.isZero()
        ? column.signHighlight.zero
        : d.isNeg()
          ? column.signHighlight.negative
          : column.signHighlight.positive) ?? null;
  }
  return { text, span, sign };
}

const HIGHLIGHT_ROW: Record<TableHighlight, string> = {
  danger: 'bg-danger-muted',
  warn: 'bg-warning-muted',
  success: 'bg-success-muted',
  info: 'bg-info-muted',
  muted: 'bg-bg-elevated'
};

const HIGHLIGHT_CELL: Record<TableHighlight, string> = {
  danger: 'text-danger',
  warn: 'text-warning',
  success: 'text-success',
  info: 'text-info',
  muted: 'text-text-muted'
};

function resolveColumn(col: TableColumn): {
  label: string;
  span: number;
  highlight?: TableHighlight;
  signHighlight?: SignHighlight;
  format?: CellFormat;
} {
  if (typeof col === 'string') {
    return { label: col, span: 1 };
  }
  const { format, currency, unit, places } = col;
  return {
    label: col.label,
    span: col.span ?? 1,
    highlight: col.highlight,
    signHighlight: col.signHighlight,
    format: { format, currency, unit, places }
  };
}

// Inferred from values, so a table sent with no formats still reads well.
type ColumnLook = {
  numeric: boolean;
  yesNo: boolean;
  code: boolean;
  name: boolean;
  long: boolean;
};

type ResolvedColumn = ReturnType<typeof resolveColumn> & {
  pad?: number;
  look: ColumnLook;
};

// An ID such as ABC1234567DEF8 or CR-04.
const CODE = /^(?=.*\d)(?=.*[A-Z])[A-Z0-9][A-Z0-9_-]{3,}$/;
const LONG_TEXT = 48;

// Skips spanning cells, redacted values and blanks.
function columnValues(rows: unknown[][], j: number): unknown[] {
  return rows
    .map((row) => row[j])
    .filter(
      (cell) =>
        !((isCellSpan(cell) || isTypedCell(cell)) && (cell.span ?? 1) > 1)
    )
    .map((cell) => (isCellSpan(cell) || isTypedCell(cell) ? cell.value : cell))
    .filter(
      (v) =>
        v !== null && v !== undefined && v !== '' && v !== '-' && !isRedacted(v)
    );
}

function readColumns(
  columns: TableColumn[],
  rows: unknown[][]
): ResolvedColumn[] {
  const read = columns.map((c, j) => {
    const col = resolveColumn(c);
    const values = columnValues(rows, j);
    let pad: number | undefined;
    const some = values.length > 0;
    // Pad unformatted numbers to the most places any has, so they line up.
    if (
      !numberFormat(col.format ?? {}) &&
      some &&
      values.every((v) => typeof v === 'number' && Number.isFinite(v))
    ) {
      // Not Math.max(...): a long table would overflow the call's arguments.
      const places = values.reduce<number>(
        (most, v) => Math.max(most, new Decimal(v as number).decimalPlaces()),
        0
      );
      if (places > 0) {
        pad = Math.min(places, 6);
      }
    }
    const numeric =
      pad !== undefined ||
      !!numberFormat(col.format ?? {}) ||
      (some && values.every((v) => readDecimal(v) !== null));
    const yesNo =
      some &&
      values.every(
        (v) => v === true || v === false || v === 'true' || v === 'false'
      );
    const code =
      !numeric &&
      some &&
      values.every((v) => typeof v === 'string' && CODE.test(v));
    const long = !numeric && values.some((v) => String(v).length > LONG_TEXT);
    return { ...col, pad, look: { numeric, yesNo, code, name: false, long } };
  });
  const nameAt = read.findIndex(
    (c) => !c.look.numeric && !c.look.yesNo && !c.look.code
  );
  return read.map((c, i) => ({
    ...c,
    look: { ...c.look, name: i === nameAt }
  }));
}

function resolveSections(data: TableData): TableSection[] {
  if (data.sections && data.sections.length > 0) {
    return data.sections;
  }
  if (!data.rows) {
    return [];
  }
  return [
    {
      rows: data.rows,
      rowHighlights: data.rowHighlights,
      cellHighlights: data.cellHighlights,
      summary: data.summary
    }
  ];
}

const CHECK_MARKS: Record<
  CheckStatus,
  { icon: React.ComponentType<{ size?: number }>; colour: string }
> = {
  pass: { icon: Check, colour: 'text-success' },
  fail: { icon: X, colour: 'text-danger' },
  error: { icon: AlertTriangle, colour: 'text-warning' },
  unverifiable: { icon: Ban, colour: 'text-text-muted' },
  not_calculated: { icon: Minus, colour: 'text-text-muted' },
  computed: { icon: Calculator, colour: 'text-text-muted' },
  stated: { icon: Scale, colour: 'text-text-muted' }
};

function sentence(text: string): string {
  return /[.!?]$/.test(text) ? text : `${text}.`;
}

// A figure outside another system's tolerance shows as a warning unless the
// check itself failed.
function CheckMark({ check }: { check: DrawnCheck }) {
  const mark = CHECK_MARKS[check.status];
  const Icon = mark.icon;
  const failed = check.status === 'fail' || check.status === 'error';
  const colour = check.outside && !failed ? 'text-warning' : mark.colour;
  const description = check.detail.join('\n');
  return (
    <Tooltip
      label={check.label}
      description={description || undefined}
      side="top"
      className="ml-1.5 inline-flex align-[-2px]"
    >
      <span
        role="img"
        aria-label={[check.label, ...check.detail].map(sentence).join(' ')}
        className={colour}
      >
        <Icon size={12} />
      </span>
    </Tooltip>
  );
}

function TableContent({
  title,
  columns,
  rows,
  rowHighlights,
  cellHighlights,
  rowChecks,
  lineBreaks = false
}: { columns: TableColumn[]; lineBreaks?: boolean } & Pick<
  TableSection,
  'title' | 'rows' | 'rowHighlights' | 'cellHighlights' | 'rowChecks'
>) {
  const resolved = readColumns(columns, rows);
  // Highlight colours only the name: a row of green figures reads as an alert.
  const nameAt = resolved.findIndex((c) => c.look.name);
  const lead = Math.max(0, nameAt);
  // Spare width goes to wrapping text (or the name), keeping figures together at the right.
  const wrapping = resolved.flatMap((c, i) =>
    c.look.long || (lineBreaks && i === 0) ? [i] : []
  );
  const fill = new Set(
    wrapping.length > 0
      ? wrapping
      : [nameAt >= 0 ? nameAt : resolved.length - 1]
  );
  return (
    // data-copy attributes are read by utils/tableCopy.
    <table
      data-copy-table
      data-copy-title={title}
      className="w-full table-auto text-xs tabular-nums"
    >
      <thead>
        <tr className="border-b border-border">
          {resolved.map((col, i) => (
            <th
              key={i}
              colSpan={col.span}
              data-align={
                col.look.numeric || col.look.yesNo ? 'right' : undefined
              }
              data-tone={col.highlight}
              className={`px-3.5 py-2.5 align-bottom text-xs font-medium ${fill.has(i) ? 'whitespace-nowrap' : 'w-px'} ${col.look.numeric || col.look.yesNo ? 'text-right' : 'text-left'} ${col.highlight ? HIGHLIGHT_CELL[col.highlight] : 'text-text-muted'}`}
            >
              {fill.has(i) ? (
                col.label
              ) : (
                // Long labels wrap rather than widen a column of short figures.
                <span className="inline-block w-max max-w-28 break-words">
                  {col.label}
                </span>
              )}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map((row, i) => {
          const rowHighlight = rowHighlights?.[i] ?? null;
          const check = rowChecks?.[i] ?? null;
          return (
            <tr
              key={i}
              className={`border-b border-border last:border-0 transition-colors ${rowHighlight ? HIGHLIGHT_ROW[rowHighlight] : 'hover:bg-text-primary/[0.025]'}`}
            >
              {row.map((cell, j) => {
                const col = resolved[j];
                const look = col?.look;
                const { text, span, sign } = readCell(cell, col);
                const blank = text === '-' || text === '';
                const cellHighlight = cellHighlights?.[i]?.[j] ?? null;
                const colHighlight = col?.highlight ?? null;
                const highlight =
                  cellHighlight ??
                  sign ??
                  colHighlight ??
                  (rowHighlight === 'muted' || j === lead
                    ? rowHighlight
                    : null);
                const tone = highlight
                  ? HIGHLIGHT_CELL[highlight]
                  : blank
                    ? 'text-text-muted/60'
                    : look?.code
                      ? 'text-text-secondary'
                      : 'text-text-primary';
                const wrap =
                  lineBreaks && j === 0
                    ? 'whitespace-pre-line break-words'
                    : look?.long
                      ? 'min-w-64 break-words'
                      : 'whitespace-nowrap';
                const copy =
                  text === null
                    ? '******'
                    : look?.yesNo && text === 'true'
                      ? '✓'
                      : blank || (look?.yesNo && text === 'false')
                        ? '—'
                        : text;
                return (
                  <td
                    key={j}
                    colSpan={span}
                    data-copy={copy}
                    data-align={
                      look?.numeric || look?.yesNo ? 'right' : undefined
                    }
                    data-tone={highlight ?? undefined}
                    className={`px-3.5 py-2.5 ${wrap} ${tone} ${look?.numeric || look?.yesNo ? 'text-right' : ''} ${look?.name ? 'font-medium' : ''} ${look?.code ? 'font-mono text-[11px]' : ''}`}
                  >
                    {text === null ? (
                      <span className="font-mono text-text-muted">******</span>
                    ) : look?.yesNo && text === 'true' ? (
                      <Check
                        size={14}
                        role="img"
                        aria-label="Yes"
                        className="inline-block align-[-2px] text-success"
                      />
                    ) : look?.yesNo && text === 'false' ? (
                      <span className="text-text-muted/60">
                        <span aria-hidden="true">—</span>
                        <span className="sr-only">No</span>
                      </span>
                    ) : blank ? (
                      '—'
                    ) : (
                      linkifyText(text)
                    )}
                    {check && j === row.length - 1 && (
                      <CheckMark check={check} />
                    )}
                  </td>
                );
              })}
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

function toMarkdownTable(
  columns: TableColumn[],
  sections: TableSection[]
): string {
  const headers = columns.map((c) =>
    (typeof c === 'string' ? c : c.label).replace(/\|/g, '\\|')
  );
  const sep = headers.map((h) => '-'.repeat(Math.max(3, h.length)));
  const parts: string[] = [
    `| ${headers.join(' | ')} |`,
    `| ${sep.join(' | ')} |`
  ];
  for (const section of sections) {
    if (section.title) {
      parts.push(
        `| **${section.title.replace(/\|/g, '\\|')}** ${headers
          .slice(1)
          .map(() => '|')
          .join(' ')} |`
      );
    }
    const resolved = readColumns(columns, section.rows);
    for (const row of section.rows) {
      const cells = row.map((cell, j) => {
        const { text } = readCell(cell, resolved[j]);
        return text === null
          ? '******'
          : text.replace(/\n/g, ' ').replace(/\|/g, '\\|');
      });
      parts.push(`| ${cells.join(' | ')} |`);
    }
  }
  return parts.join('\n');
}

function CopyTableButton({
  columns,
  sections,
  label = 'Copy as markdown table'
}: {
  columns: TableColumn[];
  sections: TableSection[];
  label?: string;
}) {
  const [copied, setCopied] = useState(false);
  const copy = () => {
    navigator.clipboard.writeText(toMarkdownTable(columns, sections));
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };
  return (
    <Tooltip label={label} side="top">
      <button
        onClick={copy}
        aria-label={copied ? 'Copied!' : label}
        className="flex items-center justify-center rounded p-1 text-text-muted transition-colors hover:bg-bg-overlay hover:text-text-primary"
      >
        {copied ? <Check size={14} /> : <Copy size={14} />}
      </button>
    </Tooltip>
  );
}

function SectionSummary({ summary }: { summary: TableSummaryStat[] }) {
  if (summary.length === 0) {
    return null;
  }
  return (
    <div className="flex flex-wrap gap-2 border-t border-border px-1.5 py-2">
      {summary.map((stat, i) => (
        <span
          key={i}
          className={`inline-flex items-center rounded-control px-2 py-0.5 text-xs font-medium ${
            stat.highlight
              ? HIGHLIGHT_ROW[stat.highlight] +
                ' ' +
                HIGHLIGHT_CELL[stat.highlight]
              : 'text-text-muted'
          }`}
        >
          {stat.text}
        </span>
      ))}
    </div>
  );
}

// Section title stays off the grey: two grey bands in a row read as one block.
function TableSectionBlock({
  columns,
  section,
  lineBreaks
}: {
  columns: TableColumn[];
  section: TableSection;
  lineBreaks?: boolean;
}) {
  return (
    <div className="overflow-hidden rounded-surface border border-border bg-bg-surface">
      {section.title && (
        <div className="flex items-center justify-between gap-2 border-b border-border px-3.5 py-2.5">
          <span className="text-xs font-semibold text-text-primary">
            {section.title}
          </span>
          <CopyTableButton
            columns={columns}
            sections={[section]}
            label="Copy this section as markdown"
          />
        </div>
      )}
      <div className="overflow-x-auto">
        <TableContent
          title={section.title}
          columns={columns}
          rows={section.rows}
          rowHighlights={section.rowHighlights}
          cellHighlights={section.cellHighlights}
          rowChecks={section.rowChecks}
          lineBreaks={lineBreaks}
        />
      </div>
      {section.summary && <SectionSummary summary={section.summary} />}
    </div>
  );
}

function SingleTable({
  title,
  extraActions,
  lineBreaks,
  ...rest
}: TableData & {
  extraActions?: React.ReactNode;
  lineBreaks?: boolean;
}) {
  const sections = resolveSections(rest);
  const multi = sections.length > 1;

  const actions = (
    <>
      {extraActions}
      <CopyTableButton
        columns={rest.columns}
        sections={sections}
        label={multi ? 'Copy all sections as markdown' : undefined}
      />
    </>
  );

  if (multi) {
    return (
      <div className="flex flex-col gap-2" onCopy={copySelectedTables}>
        <div className="flex items-center justify-between">
          {title && (
            <span className="text-xs font-semibold text-text-primary">
              {title}
            </span>
          )}
          <div className="ml-auto flex items-center gap-1">{actions}</div>
        </div>
        <div className="flex flex-col gap-2">
          {sections.map((section, i) => (
            <TableSectionBlock
              key={i}
              columns={rest.columns}
              section={section}
              lineBreaks={lineBreaks}
            />
          ))}
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-2" onCopy={copySelectedTables}>
      <div className="flex items-center justify-between">
        {title && (
          <span className="text-xs font-semibold text-text-primary">
            {title}
          </span>
        )}
        <div className="ml-auto flex items-center gap-1">{actions}</div>
      </div>
      <div className="overflow-hidden rounded-surface border border-border bg-bg-surface">
        {sections.map((section, i) => (
          <div key={i}>
            {section.title && (
              <div className="border-b border-border px-3.5 py-2.5 text-xs font-semibold text-text-primary">
                {section.title}
              </div>
            )}
            <div className="overflow-x-auto">
              <TableContent
                title={section.title}
                columns={rest.columns}
                rows={section.rows}
                rowHighlights={section.rowHighlights}
                cellHighlights={section.cellHighlights}
                rowChecks={section.rowChecks}
                lineBreaks={lineBreaks}
              />
            </div>
            {section.summary && <SectionSummary summary={section.summary} />}
          </div>
        ))}
      </div>
    </div>
  );
}

function CalculationTables({
  side,
  extraActions
}: {
  side: CalculationSide;
  extraActions?: React.ReactNode;
}) {
  const portal = useIsPortalContext();
  const tables = useMemo(
    () => calculationTables(side, { portal, locale: LOCALE }) as TableData[],
    [side, portal]
  );
  const problems = useMemo(
    () => (portal ? [] : calculationProblems(side)),
    [side, portal]
  );
  return (
    <div className="flex flex-col gap-4" onCopy={copySelectedTables}>
      {tables.map((table, i) => (
        <SingleTable
          key={i}
          {...table}
          extraActions={i === 0 ? extraActions : undefined}
          lineBreaks
        />
      ))}
      {problems.length > 0 && (
        <div className="flex items-start gap-2 rounded-control bg-warning-muted px-3 py-2 text-xs text-warning">
          <AlertTriangle size={14} className="mt-0.5 shrink-0" />
          <ul className="space-y-0.5">
            {problems.map((p, k) => (
              <li key={k}>{p}</li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

function isTableData(d: unknown): d is TableData {
  return (
    typeof d === 'object' &&
    d !== null &&
    Array.isArray((d as TableData).columns) &&
    (Array.isArray((d as TableData).rows) ||
      Array.isArray((d as TableData).sections))
  );
}

export default function DataTable({
  data,
  extraActions
}: {
  data: unknown;
  extraActions?: React.ReactNode;
}) {
  const d = data as Record<string, unknown>;

  if (isCalculationSide(d)) {
    return <CalculationTables side={d} extraActions={extraActions} />;
  }

  if (isTableData(d)) {
    return <SingleTable {...d} extraActions={extraActions} />;
  }

  if (isChartGroup(d)) {
    return <ChartBlock data={data} />;
  }

  return <CodeBlock code={jsonWithRedacted(data)} language="json" />;
}
