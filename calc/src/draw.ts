// Rows are never stored: every reader draws them with this, so a fix here
// reaches every trace.

import { Decimal, decimalText, isRedacted, readDecimal } from './decimal';
import {
  isCurrency,
  lineAlertLevel,
  lineKind,
  lineUnit,
  PLACEHOLDER
} from './calculate';
import { parseFormula, printFormula, type BinaryOp } from './formula';
import type {
  Calculation,
  CalculationResult,
  CheckStatus,
  Line,
  LineKind,
  LineResult,
  TableHighlight,
  Value
} from './types';

export type DrawOptions = {
  // BCP 47.
  locale?: string;
  // `true` for the team, who always see failed checks; 'opted_in' for a
  // portal, which sees only checks that opt into alerts.
  showChecks?: boolean | 'opted_in';
};

// The outcome, then the working behind it, one item per line of text.
export type DrawnCheck = {
  status: CheckStatus;
  // Outside another system's tolerance, whatever its own check says.
  outside?: true;
  label: string;
  detail: string[];
};

export type DrawnRow =
  | {
      type: 'line';
      key: string;
      kind: LineKind;
      // One per column. Total, subtotal and info lines in the charges layout have
      // a single full-width cell.
      cells: string[];
      fullWidth: boolean;
      detail?: string;
      highlight: TableHighlight | null;
      // Absent where there's nothing this reader may see.
      check?: DrawnCheck;
    }
  | { type: 'note'; text: string; highlight: 'muted' };

export type DrawnCalculation = {
  key: string;
  title?: string;
  columns: string[];
  rows: DrawnRow[];
  summary: { text: string; highlight?: TableHighlight }[];
};

const DEFAULT_LOCALE = 'en-AU';
const COUNT_UNITS: Record<string, string> = {
  days: 'day',
  months: 'month',
  years: 'year',
  hours: 'hour'
};

// --- Formatting ---

function grouped(
  text: string,
  locale: string,
  minimum: number,
  maximum: number
): string {
  return new Intl.NumberFormat(locale, {
    minimumFractionDigits: minimum,
    maximumFractionDigits: maximum
  }).format(text as unknown as number);
}

function rounded(d: Decimal, places: number): string {
  return decimalText(d.toDecimalPlaces(places, Decimal.ROUND_HALF_UP));
}

export function formatMoney(
  d: Decimal,
  currency: string,
  places: number,
  locale = DEFAULT_LOCALE
): string {
  return new Intl.NumberFormat(locale, {
    style: 'currency',
    currency,
    minimumFractionDigits: places,
    maximumFractionDigits: places
  }).format(rounded(d, places) as unknown as number);
}

// Trailing zeros dropped; "1 day" but "2 days".
export function formatQuantity(
  d: Decimal,
  unit: string | undefined,
  places = 2,
  locale = DEFAULT_LOCALE
): string {
  const text = grouped(rounded(d, places), locale, 0, places);
  if (!unit) {
    return text;
  }
  if (unit === '%') {
    return formatPercent(d, places, locale);
  }
  const singular = d.abs().eq(1) ? COUNT_UNITS[unit] : undefined;
  return `${text} ${singular ?? unit}`;
}

export function formatPercent(
  fraction: Decimal,
  places = 2,
  locale = DEFAULT_LOCALE
): string {
  return `${grouped(rounded(fraction.times(100), places), locale, 0, places)}%`;
}

// Currency rates get 2 to 6 places.
export function formatRate(
  d: Decimal,
  rateUnit: string | undefined,
  locale = DEFAULT_LOCALE
): string {
  if (rateUnit === '%') {
    return formatPercent(d, 2, locale);
  }
  const [head, ...rest] = (rateUnit ?? '').split('/');
  const per = rest.join('/');
  if (isCurrency(head)) {
    const money = new Intl.NumberFormat(locale, {
      style: 'currency',
      currency: head,
      minimumFractionDigits: 2,
      maximumFractionDigits: 6
    }).format(rounded(d, 6) as unknown as number);
    return per ? `${money}/${per}` : money;
  }
  const text = grouped(rounded(d, 6), locale, 0, 6);
  return rateUnit ? `${text} ${rateUnit}` : text;
}

export function formatValue(
  value: Value | string | null | undefined,
  unit: string | undefined,
  places: number,
  locale = DEFAULT_LOCALE
): string {
  if (value === undefined) {
    return '';
  }
  if (value === null) {
    return 'Not calculated';
  }
  if (isRedacted(value)) {
    return 'Redacted';
  }
  if (typeof value === 'boolean') {
    return value ? 'Yes' : 'No';
  }
  const d = readDecimal(value);
  if (!d) {
    return String(value);
  }
  if (isCurrency(unit)) {
    return formatMoney(d, unit!, places, locale);
  }
  // e.g. AUD/kWh.
  if (unit && isCurrency(unit.split('/')[0]) && unit.includes('/')) {
    return formatRate(d, unit, locale);
  }
  return formatQuantity(d, unit, places, locale);
}

// --- Drawing ---

type Context = {
  calc: Calculation;
  results: Map<string, LineResult>;
  locale: string;
};

function inputOf(calc: Calculation, key: string) {
  return (calc.inputs ?? []).find((i) => i.key === key);
}

function lineOf(calc: Calculation, key: string) {
  return calc.lines.find((l) => l.key === key);
}

function lineValue(
  line: Line,
  ctx: Context
): Value | string | null | undefined {
  const result = ctx.results.get(line.key);
  if (line.value !== undefined && readDecimal(line.value) === null) {
    // Text, a boolean, null or redacted: shown as sent.
    return line.value;
  }
  return result ? result.value : line.value;
}

function places(line: Line, ctx: Context): number {
  if (line.places !== undefined) {
    return line.places;
  }
  return isCurrency(lineUnit(line, ctx.calc)) ? (ctx.calc.places ?? 2) : 2;
}

function formatKey(key: string, ctx: Context): string | undefined {
  const input = inputOf(ctx.calc, key);
  if (input) {
    // Money to the calculation's places, quantities and percentages to 2, rates to 6.
    return formatValue(
      input.value,
      input.unit,
      input.places ?? (isCurrency(input.unit) ? (ctx.calc.places ?? 2) : 2),
      ctx.locale
    );
  }
  const line = lineOf(ctx.calc, key);
  if (line) {
    return formatValue(
      lineValue(line, ctx),
      lineUnit(line, ctx.calc),
      places(line, ctx),
      ctx.locale
    );
  }
  return undefined;
}

// An unknown key is left as written.
export function fillPlaceholders(text: string, ctx: Context): string {
  return text.replace(PLACEHOLDER, (whole, key: string) => {
    return formatKey(key, ctx) ?? whole;
  });
}

const WORKING_OPS: Partial<Record<BinaryOp, string>> = {
  '*': '\u00d7',
  '/': '\u00f7',
  '-': '\u2212'
};

// The explain template, or the formula with values in place:
// max(daily_usage_cost / peak, 0) reads max($3.20 \u00f7 $0.315/kWh, 0).
function workingText(
  line: Line,
  result: LineResult | undefined,
  ctx: Context
): string {
  if (line.explain) {
    return fillPlaceholders(line.explain, ctx);
  }
  if (result?.formula) {
    return formulaWorking(result.formula, ctx);
  }
  return line.source ?? '';
}

function showsCheck(line: Line, calc: Calculation, options: DrawOptions) {
  return options.showChecks === 'opted_in'
    ? lineAlertLevel(line, calc) !== undefined
    : options.showChecks === true;
}

function highlightFor(
  line: Line,
  kind: LineKind,
  result: LineResult | undefined,
  calc: Calculation,
  options: DrawOptions
): TableHighlight | null {
  if (
    (result?.status === 'fail' || result?.status === 'error') &&
    showsCheck(line, calc, options)
  ) {
    return 'danger';
  }
  if (line.highlight) {
    return line.highlight;
  }
  if (kind === 'total') {
    return 'info';
  }
  return kind === 'info' || kind === 'working' ? 'muted' : null;
}

function formulaWorking(formula: string, ctx: Context): string {
  try {
    return printFormula(parseFormula(formula), {
      ref: (key) => formatKey(key, ctx) ?? key,
      op: (op) => WORKING_OPS[op] ?? op,
      minus: '\u2212'
    });
  } catch {
    return formula;
  }
}

// So a check's working shows the unrounded figure ($238.8099).
function exactValue(
  text: string,
  unit: string | undefined,
  minimum: number,
  ctx: Context
): string {
  const decimals = text.split('.')[1]?.length ?? 0;
  return formatValue(
    text,
    unit,
    Math.max(minimum, Math.min(6, decimals)),
    ctx.locale
  );
}

const CHECK_LABELS: Record<CheckStatus, string> = {
  pass: 'Matches its formula',
  fail: "Doesn't match its formula",
  error: "Its formula couldn't be checked",
  unverifiable: "Can't be checked",
  not_calculated: 'Not calculated',
  computed: 'Worked out by Recount',
  stated: 'Stated'
};

// Teams see every check; portals only those that opt in. Working for a
// computed or agreed-uncalculated value isn't a check, so everyone sees it.
// Stated lines show nothing unless reconciled with another system.
function checkFor(
  line: Line,
  result: LineResult | undefined,
  ctx: Context,
  options: DrawOptions
): DrawnCheck | undefined {
  if (!result) {
    return undefined;
  }
  const shown = showsCheck(line, ctx.calc, options);
  const neutral =
    result.status === 'computed' || result.status === 'not_calculated';
  const status: CheckStatus = shown || neutral ? result.status : 'stated';
  const expected =
    result.expected && (shown || line.expected?.level !== undefined)
      ? result.expected
      : undefined;
  if (status === 'stated' && !expected) {
    return undefined;
  }
  const unit = lineUnit(line, ctx.calc);
  const minimum = places(line, ctx);
  const detail: string[] = [];
  if (result.formula && status !== 'stated') {
    const working = formulaWorking(result.formula, ctx);
    // A fractional power is worked out to 34 digits, not exactly.
    const equals = result.approximate ? '\u2248' : '=';
    detail.push(
      result.evaluated
        ? `${working} ${equals} ${exactValue(result.evaluated, unit, minimum, ctx)}`
        : working
    );
  }
  if (status === 'fail' && result.difference !== undefined && result.value) {
    const off = decimalText(new Decimal(result.difference).abs());
    detail.push(
      `The line states ${exactValue(result.value, unit, minimum, ctx)}, ${exactValue(off, unit, minimum, ctx)} off.`
    );
  }
  if (result.reason && status !== 'stated') {
    detail.push(result.reason);
  }
  if (expected) {
    const source = expected.source ?? 'Expected';
    if (expected.value === null) {
      detail.push(`${source}: no figure to compare.`);
    } else {
      const other = exactValue(expected.value, unit, minimum, ctx);
      detail.push(
        expected.difference === null
          ? `${source}: ${other}.`
          : `${source}: ${other}, ${exactValue(decimalText(new Decimal(expected.difference).abs()), unit, minimum, ctx)} off, ${expected.within ? 'within' : 'outside'} tolerance.`
      );
    }
    if (expected.reason) {
      detail.push(expected.reason);
    }
  }
  return {
    status,
    ...(expected?.within === false && { outside: true as const }),
    label:
      status === 'stated'
        ? `Stated, compared with ${expected!.source ?? 'an expected figure'}`
        : CHECK_LABELS[status],
    detail
  };
}

export function drawCalculation(
  calc: Calculation,
  result: CalculationResult,
  options: DrawOptions = {}
): DrawnCalculation {
  const ctx: Context = {
    calc,
    results: new Map(result.lines.map((l) => [l.key, l])),
    locale: options.locale ?? DEFAULT_LOCALE
  };
  const layout = calc.layout ?? 'charges';
  const labels = calc.columnLabels ?? {};
  const columns =
    layout === 'charges'
      ? [
          labels.charge ?? 'Charge',
          labels.quantity ?? 'Quantity',
          labels.rate ?? 'Rate',
          labels.amount ?? 'Amount'
        ]
      : [
          labels.step ?? 'Step',
          labels.working ?? 'Working',
          labels.value ?? 'Value'
        ];

  const rows: DrawnRow[] = calc.lines.map((line) => {
    const kind = lineKind(line, calc);
    const lineResult = ctx.results.get(line.key);
    const label = fillPlaceholders(line.label ?? line.key, ctx);
    const unit = lineUnit(line, calc);
    const formatted = formatValue(
      lineValue(line, ctx),
      unit,
      places(line, ctx),
      ctx.locale
    );
    // A failed formula with no stated figure has no value, which differs from
    // one the engine says wasn't calculated.
    const value =
      line.value === undefined && lineResult?.status === 'error'
        ? "Couldn't be evaluated"
        : lineResult?.approximate && line.value === undefined
          ? `\u2248 ${formatted}`
          : formatted;
    const detail = line.detail ? fillPlaceholders(line.detail, ctx) : undefined;
    const highlight = highlightFor(line, kind, lineResult, calc, options);
    const check = checkFor(line, lineResult, ctx, options);

    if (
      layout === 'charges' &&
      (kind === 'total' || kind === 'subtotal' || kind === 'info')
    ) {
      return {
        type: 'line',
        key: line.key,
        kind,
        cells: [`${label}: ${value}`],
        fullWidth: true,
        ...(detail !== undefined && { detail }),
        highlight,
        ...(check && { check })
      };
    }
    if (layout === 'steps') {
      return {
        type: 'line',
        key: line.key,
        kind,
        cells: [label, workingText(line, lineResult, ctx), value],
        fullWidth: false,
        ...(detail !== undefined && { detail }),
        highlight,
        ...(check && { check })
      };
    }

    // A quantity in a currency is money: "$540.13", not "540.13 AUD".
    const quantityUnit = line.quantityUnit ?? quantityUnitOf(line, ctx);
    const quantity =
      lineResult?.quantity != null
        ? formatValue(
            lineResult.quantity,
            quantityUnit,
            isCurrency(quantityUnit) ? (calc.places ?? 2) : 2,
            ctx.locale
          )
        : '';
    const rateUnit =
      line.rateUnit ??
      (unit && (line.quantityUnit ?? quantityUnitOf(line, ctx))
        ? `${unit}/${perUnit(line.quantityUnit ?? quantityUnitOf(line, ctx)!)}`
        : unit);
    const rate =
      lineResult?.rate != null
        ? formatRate(new Decimal(lineResult.rate), rateUnit, ctx.locale)
        : '';
    return {
      type: 'line',
      key: line.key,
      kind,
      cells: [label, quantity, rate, value],
      fullWidth: false,
      ...(detail !== undefined && { detail }),
      highlight,
      ...(check && { check })
    };
  });

  for (const note of calc.notes ?? []) {
    rows.push({
      type: 'note',
      text: fillPlaceholders(note, ctx),
      highlight: 'muted'
    });
  }

  return {
    key: calc.key,
    ...(calc.title !== undefined && {
      title: fillPlaceholders(calc.title, ctx)
    }),
    columns,
    rows,
    summary: (calc.summary ?? []).map((s) => ({
      ...s,
      text: fillPlaceholders(s.text, ctx)
    }))
  };
}

function quantityUnitOf(line: Line, ctx: Context): string | undefined {
  if (
    typeof line.quantity !== 'string' ||
    !/^[a-z][a-z0-9_]*$/.test(line.quantity)
  ) {
    return undefined;
  }
  const input = inputOf(ctx.calc, line.quantity);
  if (input) {
    return input.unit;
  }
  const source = lineOf(ctx.calc, line.quantity);
  return source ? lineUnit(source, ctx.calc) : undefined;
}

// "days" reads "$0.67/day" as a rate.
function perUnit(unit: string): string {
  return COUNT_UNITS[unit] ?? unit;
}

// In the table data shape DataTable and copy-as-markdown read.
export function toTableSection(drawn: DrawnCalculation): {
  title?: string;
  rows: unknown[][];
  rowHighlights: (TableHighlight | null)[];
  rowChecks?: (DrawnCheck | null)[];
  summary?: { text: string; highlight?: TableHighlight }[];
} {
  const width = drawn.columns.length;
  const rows: unknown[][] = [];
  const rowHighlights: (TableHighlight | null)[] = [];
  const rowChecks = drawn.rows.map((r) =>
    r.type === 'line' ? (r.check ?? null) : null
  );
  for (const row of drawn.rows) {
    if (row.type === 'note' || row.fullWidth) {
      const text = row.type === 'note' ? row.text : row.cells[0];
      rows.push([{ __cellSpan: true, span: width, value: text }]);
    } else {
      const [label, ...rest] = row.cells;
      rows.push([row.detail ? `${label}\n${row.detail}` : label, ...rest]);
    }
    rowHighlights.push(row.highlight);
  }
  return {
    ...(drawn.title !== undefined && { title: drawn.title }),
    rows,
    rowHighlights,
    ...(rowChecks.some((c) => c !== null) && { rowChecks }),
    ...(drawn.summary.length > 0 && { summary: drawn.summary })
  };
}
