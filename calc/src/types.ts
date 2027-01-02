// A calculation as an integration sends it, on a table span's input or output
// (`{ calculations: [...] }`).

export const CALCULATION_VERSION = 1;

export type Redacted = { __redacted: true };

// Numbers may also arrive as decimal strings (`"0.0316"`) to keep precision.
export type Value = number | string | boolean | null | Redacted;

export type AlertLevel = 'warn' | 'error';

export type TableHighlight = 'danger' | 'warn' | 'success' | 'info' | 'muted';

export type LineKind =
  'charge' | 'step' | 'working' | 'subtotal' | 'total' | 'info';

// Absolute in the line's unit (0.01), or a percentage of the compared value ("0.1%").
export type Tolerance = number | `${number}%`;

export type Expected = {
  value: Value;
  source?: string;
  tolerance?: Tolerance;
  // Present = this reconciliation alone opts into alerts.
  level?: AlertLevel;
  reason?: string;
};

export type Input = {
  key: string;
  label?: string;
  value: Value;
  unit?: string;
  places?: number;
  source?: string;
  sourceSpan?: string;
  description?: string;
};

export type Line = {
  key: string;
  label?: string;
  // Left out on a derived line; Recount computes it.
  value?: Value;
  // A claim Recount checks. `null` marks the line stated even with a quantity and rate.
  formula?: string | null;
  // `null` says it wasn't calculated, so neither is quantity x rate.
  quantity?: number | string | null;
  rate?: number | string | null;
  times?: number | string | null;
  quantityUnit?: string;
  rateUnit?: string;
  unit?: string;
  places?: number;
  kind?: LineKind;
  primary?: boolean;
  tags?: string[];
  highlight?: TableHighlight;
  detail?: string;
  explain?: string;
  source?: string;
  sourceSpan?: string;
  expected?: Expected;
  tolerance?: Tolerance;
  alerts?: 'none' | AlertLevel;
};

export type Calculation = {
  version?: number;
  key: string;
  title?: string;
  layout?: 'charges' | 'steps';
  currency?: string;
  places?: number;
  tolerance?: Tolerance;
  alerts?: 'none' | AlertLevel;
  // What its alerts are about, such as a supplier: each is an issue of its own.
  // The key can't say, as record sets find the calculation by it.
  alertKey?: string;
  columnLabels?: Partial<
    Record<
      'charge' | 'quantity' | 'rate' | 'amount' | 'step' | 'working' | 'value',
      string
    >
  >;
  inputs?: Input[];
  lines: Line[];
  notes?: string[];
  summary?: { text: string; highlight?: TableHighlight }[];
};

// --- What evaluation produces ---

export type CheckStatus =
  | 'pass'
  | 'fail'
  | 'error'
  | 'stated'
  | 'unverifiable'
  | 'not_calculated'
  | 'computed';

export type ExpectedResult = {
  value: string | null;
  difference: string | null;
  within: boolean | null;
  source?: string;
  reason?: string;
};

// Numbers are exact decimal strings, so nothing is lost downstream.
export type LineResult = {
  key: string;
  status: CheckStatus;
  // With quantity x rate shorthand and sum_kind() / sum_tagged() expanded.
  // Absent for stated lines.
  formula?: string;
  // The stated value, or the evaluated one for a computed line.
  value: string | null;
  evaluated?: string | null;
  difference?: string;
  // Why a line is `error`, `unverifiable` or `fail` on a null.
  reason?: string;
  quantity?: string | null;
  rate?: string | null;
  times?: string | null;
  // A fractional power was used, so the value is approximate.
  approximate?: true;
  expected?: ExpectedResult;
  // Problems that don't change the check, e.g. an unresolved {key} placeholder.
  problems?: string[];
};

export type Coverage = Record<CheckStatus, number>;

export type CalculationAlert = {
  // Stays the same as the label's counts change, so its runs are one issue.
  key: string;
  label: string;
  level: AlertLevel;
  origin: 'recount';
  // The difference when there's a number to give; otherwise the target says why.
  checks: { target: string; value?: number }[];
};

export type CalculationResult = {
  key: string;
  evaluator: string;
  lines: LineResult[];
  primary: string | null;
  coverage: Coverage;
  reconciliations: { within: number; outside: number; largest: string | null };
  // e.g. a duplicate key.
  problems: string[];
  // Only when something opts in.
  alerts: CalculationAlert[];
};

// Its alerts have joined the span's.
export type StoredCalculationResult = Omit<CalculationResult, 'alerts'>;

// `results[i]` is `calculations[i]` evaluated at ingest.
export type CalculationSide = {
  calculations: Calculation[];
  results?: StoredCalculationResult[];
};
