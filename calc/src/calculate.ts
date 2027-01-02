// Evaluates a whole calculation. Ingest stores the result beside it, and
// @refactorlabs/recount-calc's check() returns it.

import { Decimal, decimalText, isRedacted, readDecimal } from './decimal';
import { evaluate, type Evaluated, type Operand } from './evaluate';
import {
  expandSums,
  FormulaError,
  isValidKey,
  parseFormula,
  printFormula,
  references,
  type Node
} from './formula';
import {
  CALCULATION_VERSION,
  type AlertLevel,
  type Calculation,
  type CalculationAlert,
  type CalculationResult,
  type CalculationSide,
  type CheckStatus,
  type Coverage,
  type ExpectedResult,
  type Line,
  type LineKind,
  type LineResult,
  type Tolerance,
  type Value
} from './types';

// Bump whenever evaluation could give a different answer. Stored with every
// result, so old checks are read as the version that made them.
export const EVALUATOR_VERSION = '1.0.0';

const CHECK_STATUSES: CheckStatus[] = [
  'pass',
  'fail',
  'error',
  'stated',
  'unverifiable',
  'not_calculated',
  'computed'
];

const MAX_ALERT_CHECKS = 200;
const MAX_ALERT_LABEL = 128;

function operandOf(value: Value | undefined): Operand {
  if (value === null || value === undefined) {
    return { kind: 'null' };
  }
  if (isRedacted(value)) {
    return { kind: 'redacted' };
  }
  const d = readDecimal(value);
  return d ? { kind: 'number', value: d } : { kind: 'text' };
}

// An exact decimal string, or null when not a number.
function valueText(value: Value | undefined): string | null {
  const d = readDecimal(value);
  return d ? decimalText(d) : null;
}

export function lineKind(line: Line, calc: Calculation): LineKind {
  return line.kind ?? (calc.layout === 'steps' ? 'step' : 'charge');
}

export function lineUnit(line: Line, calc: Calculation): string | undefined {
  return (
    line.unit ??
    ((calc.layout ?? 'charges') === 'charges' ? calc.currency : undefined)
  );
}

export function isCurrency(unit: string | undefined): boolean {
  return unit !== undefined && /^[A-Z]{3}$/.test(unit);
}

// Sets the default tolerance: half of the last place shown.
export function displayPlaces(line: Line, calc: Calculation): number {
  if (line.places !== undefined) {
    return line.places;
  }
  const unit = lineUnit(line, calc);
  if (isCurrency(unit)) {
    return calc.places ?? 2;
  }
  // A percent is a fraction shown to 2 places of percent: 4 of fraction.
  return unit === '%' ? 4 : 2;
}

function allowance(
  tolerance: Tolerance | undefined,
  places: number,
  against: Decimal
): Decimal {
  if (tolerance === undefined) {
    return new Decimal(5).times(new Decimal(10).pow(-(places + 1)));
  }
  if (typeof tolerance === 'string') {
    const percent = readDecimal(tolerance.replace(/%$/, ''));
    return percent ? against.abs().times(percent).div(100) : new Decimal(0);
  }
  const absolute = readDecimal(tolerance);
  return absolute ? absolute.abs() : new Decimal(0);
}

function operandNode(value: number | string | null): Node {
  if (value === null) {
    throw new FormulaError('type', "This value wasn't calculated.");
  }
  if (typeof value === 'number') {
    const d = readDecimal(value);
    if (!d) {
      throw new FormulaError('type', `${value} isn't a usable number.`);
    }
    return d.isNeg()
      ? {
          type: 'unary',
          op: '-',
          arg: { type: 'number', value: decimalText(d.neg()) }
        }
      : { type: 'number', value: decimalText(d) };
  }
  return parseFormula(value);
}

// Written, or implied by quantity x rate. `null` means the line is stated.
function claimedFormula(line: Line): Node | null {
  if (typeof line.formula === 'string') {
    return parseFormula(line.formula);
  }
  if (line.formula === null) {
    return null;
  }
  if (line.quantity !== undefined && line.rate !== undefined) {
    let node: Node = {
      type: 'binary',
      op: '*',
      left: operandNode(line.quantity),
      right: operandNode(line.rate)
    };
    if (line.times !== undefined) {
      node = {
        type: 'binary',
        op: '*',
        left: node,
        right: operandNode(line.times)
      };
    }
    return node;
  }
  return null;
}

function notCalculatedPart(
  line: Line
): 'quantity' | 'rate' | 'times' | undefined {
  if (
    line.formula !== undefined ||
    line.quantity === undefined ||
    line.rate === undefined
  ) {
    return undefined;
  }
  return (['quantity', 'rate', 'times'] as const).find(
    (field) => line[field] === null
  );
}

// Says nothing about whether it parses.
function claimsFormula(line: Line): boolean {
  return (
    typeof line.formula === 'string' ||
    (line.formula === undefined &&
      line.quantity !== undefined &&
      line.rate !== undefined)
  );
}

export const PLACEHOLDER = /\{([a-z][a-z0-9_]*)\}/g;

function unknownPlaceholders(
  text: string | undefined,
  keys: ReadonlySet<string>
): string[] {
  if (!text) {
    return [];
  }
  return [...text.matchAll(PLACEHOLDER)]
    .filter(([, key]) => !keys.has(key))
    .map(
      ([whole]) =>
        `${whole} doesn't name an input or line, so it's shown as written.`
    );
}

function higher(a: AlertLevel | undefined, b: AlertLevel | undefined) {
  return a === 'error' || b === 'error' ? 'error' : (a ?? b);
}

function optIn(level: 'none' | AlertLevel | undefined): AlertLevel | undefined {
  return level === 'warn' || level === 'error' ? level : undefined;
}

// The line's own opt-in, else the calculation's. Undefined when neither, and
// then portals don't show its check either.
export function lineAlertLevel(
  line: Line,
  calc: Calculation
): AlertLevel | undefined {
  return line.alerts === 'none'
    ? undefined
    : (optIn(line.alerts) ?? optIn(calc.alerts));
}

export function zeroCoverage(): Coverage {
  return Object.fromEntries(CHECK_STATUSES.map((s) => [s, 0])) as Coverage;
}

// No arithmetic, so it can't fail itself. Used when the evaluator crashes.
export function unevaluatedResult(
  calc: Calculation,
  reason: string
): CalculationResult {
  const lines: LineResult[] = calc.lines.map((line) => {
    const claims = claimsFormula(line);
    return {
      key: line.key,
      status: claims ? 'error' : 'stated',
      value: valueText(line.value),
      ...(claims && { reason })
    };
  });
  const coverage = zeroCoverage();
  for (const l of lines) {
    coverage[l.status]++;
  }
  return {
    key: calc.key,
    evaluator: EVALUATOR_VERSION,
    lines,
    primary: primaryLine(calc),
    coverage,
    reconciliations: { within: 0, outside: 0, largest: null },
    problems: [],
    alerts: []
  };
}

export function isCalculationSide(value: unknown): value is CalculationSide {
  return (
    typeof value === 'object' &&
    value !== null &&
    Array.isArray((value as { calculations?: unknown }).calculations)
  );
}

// Readers never evaluate: a side stored without results reads as unevaluated.
export function storedResult(
  side: CalculationSide,
  index: number
): CalculationResult {
  const calc = side.calculations[index];
  const stored = side.results?.[index];
  return stored && stored.key === calc.key
    ? { ...stored, alerts: [] }
    : unevaluatedResult(calc, "This calculation wasn't evaluated.");
}

export function evaluateCalculation(calc: Calculation): CalculationResult {
  const problems: string[] = [];
  if (calc.version !== undefined && calc.version !== CALCULATION_VERSION) {
    problems.push(
      `Calculation version ${calc.version} isn't supported; this evaluator reads version ${CALCULATION_VERSION}.`
    );
  }

  const inputs = new Map<string, Value>();
  const lineIndex = new Map<string, number>();
  const seen = new Set<string>();
  const claim = (key: string, what: string) => {
    if (!isValidKey(key)) {
      problems.push(
        `"${key}" isn't a usable key for ${what}: keys are lower-case letters, digits and _, start with a letter, and can't be a function name or and/or/not.`
      );
    }
    if (seen.has(key)) {
      problems.push(`The key "${key}" is used more than once.`);
    }
    seen.add(key);
  };
  for (const input of calc.inputs ?? []) {
    claim(input.key, 'an input');
    if (!inputs.has(input.key)) {
      inputs.set(input.key, input.value);
    }
  }
  calc.lines.forEach((line, i) => {
    claim(line.key, 'a line');
    if (!lineIndex.has(line.key)) {
      lineIndex.set(line.key, i);
    }
  });

  const textProblems = [
    calc.title,
    ...(calc.notes ?? []),
    ...(calc.summary ?? []).map((s) => s.text)
  ].flatMap((text) => unknownPlaceholders(text, seen));
  problems.push(...textProblems);

  const results: LineResult[] = [];
  const operands = new Map<string, Operand>();

  const sumsAbove =
    (index: number) =>
    (fn: 'sum_kind' | 'sum_tagged', name: string): string[] =>
      calc.lines
        .slice(0, index)
        .filter((above) =>
          fn === 'sum_kind'
            ? lineKind(above, calc) === name
            : (above.tags ?? []).includes(name)
        )
        .map((above) => above.key);

  const lookupAt =
    (index: number) =>
    (key: string): Operand => {
      const name = nameOf(calc, key);
      if (inputs.has(key)) {
        return { ...operandOf(inputs.get(key)), name };
      }
      const at = lineIndex.get(key);
      if (at !== undefined && at < index) {
        return { ...(operands.get(key) ?? { kind: 'unknown' }), name };
      }
      return { kind: 'unknown', name };
    };

  calc.lines.forEach((line, index) => {
    const lookup = lookupAt(index);
    const stated = line.value;
    const result: LineResult = {
      key: line.key,
      status: 'stated',
      value: valueText(stated)
    };

    for (const field of ['quantity', 'rate', 'times'] as const) {
      const raw = line[field];
      if (raw === undefined) {
        continue;
      }
      if (raw === null) {
        result[field] = null;
        continue;
      }
      try {
        const evaluated = evaluate(
          expandSums(operandNode(raw), sumsAbove(index)),
          lookup
        );
        result[field] =
          evaluated.kind === 'number' ? decimalText(evaluated.value) : null;
      } catch {
        result[field] = null;
      }
    }

    const missing = notCalculatedPart(line);
    let formula: Node | null = null;
    if (!missing) {
      try {
        formula = claimedFormula(line);
      } catch (e) {
        result.status = 'error';
        result.reason = e instanceof Error ? e.message : String(e);
      }
    }

    if (missing) {
      judge(result, { kind: 'null', key: missing }, line, calc, stated);
      // The judge names keys; this is the line's own quantity or rate.
      result.reason = result.reason
        ?.replace(
          `It uses "${nameOf(calc, missing)}", which wasn't calculated.`,
          `Its ${missing} wasn't calculated.`
        )
        .replace(
          `its formula uses "${nameOf(calc, missing)}", which wasn't calculated`,
          `its ${missing} wasn't calculated`
        );
    } else if (formula) {
      const expanded = expandSums(formula, sumsAbove(index));
      result.formula = printFormula(expanded);

      const unresolved = references(expanded).find((key) => {
        if (inputs.has(key)) {
          return false;
        }
        const at = lineIndex.get(key);
        return at === undefined || at >= index;
      });
      let evaluated: Evaluated;
      if (unresolved !== undefined) {
        const at = lineIndex.get(unresolved);
        evaluated = {
          kind: 'error',
          reason:
            at === index
              ? `The formula refers to its own line, "${nameOf(calc, unresolved)}".`
              : at !== undefined
                ? `"${nameOf(calc, unresolved)}" is a later line; a formula can only use inputs and lines above it.`
                : `There's no input or line called "${unresolved}".`
        };
      } else {
        evaluated = evaluate(expanded, lookup);
      }
      judge(result, evaluated, line, calc, stated);
    } else if (result.status !== 'error') {
      result.status = 'stated';
    }

    // Lines below see the stated value when there is one.
    if (stated !== undefined) {
      operands.set(line.key, operandOf(stated));
    } else if (result.status === 'computed') {
      operands.set(line.key, {
        kind: 'number',
        value: new Decimal(result.value as string)
      });
    } else if (result.status === 'unverifiable') {
      operands.set(line.key, { kind: 'redacted' });
    } else if (result.status === 'not_calculated') {
      operands.set(line.key, { kind: 'null' });
    } else {
      operands.set(line.key, { kind: 'error' });
    }

    if (line.expected) {
      result.expected = reconcile(result.value, line, calc);
    }
    const lineProblems = [line.label, line.detail, line.explain].flatMap(
      (text) => unknownPlaceholders(text, seen)
    );
    if (lineProblems.length > 0) {
      result.problems = lineProblems;
    }
    results.push(result);
  });

  const coverage = zeroCoverage();
  for (const r of results) {
    coverage[r.status]++;
  }

  let within = 0;
  let outside = 0;
  let largest: Decimal | null = null;
  for (const r of results) {
    if (!r.expected || r.expected.within === null) {
      continue;
    }
    if (r.expected.within) {
      within++;
    } else {
      outside++;
    }
    if (r.expected.difference !== null) {
      const d = new Decimal(r.expected.difference).abs();
      if (!largest || d.gt(largest)) {
        largest = d;
      }
    }
  }

  return {
    key: calc.key,
    evaluator: EVALUATOR_VERSION,
    lines: results,
    primary: primaryLine(calc),
    coverage,
    reconciliations: {
      within,
      outside,
      largest: largest ? decimalText(largest) : null
    },
    problems,
    alerts: alertsFor(calc, results, textProblems)
  };
}

// Its label ("Controlled load", not "cl"), unless missing or templated.
function nameOf(calc: Calculation, key: string): string {
  const label =
    calc.inputs?.find((i) => i.key === key)?.label ??
    calc.lines.find((l) => l.key === key)?.label;
  return label && !label.includes('{') ? label : key;
}

function judge(
  result: LineResult,
  evaluated: Evaluated,
  line: Line,
  calc: Calculation,
  stated: Value | undefined
): void {
  if (evaluated.kind === 'error') {
    result.status = 'error';
    result.reason = evaluated.reason;
    result.evaluated = null;
    return;
  }
  if (evaluated.kind === 'unverifiable') {
    result.status = 'unverifiable';
    result.reason = `It uses "${nameOf(calc, evaluated.key)}", which is redacted.`;
    result.evaluated = null;
    return;
  }
  if (evaluated.kind === 'number' && evaluated.approximate) {
    result.approximate = true;
  }
  const value = evaluated.kind === 'number' ? evaluated.value : null;
  result.evaluated = value ? decimalText(value) : null;

  if (stated === undefined) {
    result.value = result.evaluated;
    result.status = value ? 'computed' : 'not_calculated';
    if (!value && evaluated.kind === 'null') {
      result.reason = `It uses "${nameOf(calc, evaluated.key)}", which wasn't calculated.`;
    }
    return;
  }
  if (isRedacted(stated)) {
    result.status = 'unverifiable';
    result.reason = 'The stated value is redacted.';
    return;
  }
  if (stated === null) {
    if (!value) {
      result.status = 'not_calculated';
      if (evaluated.kind === 'null') {
        result.reason = `It uses "${nameOf(calc, evaluated.key)}", which wasn't calculated.`;
      }
    } else {
      result.status = 'fail';
      result.reason = `The line says it wasn't calculated, but its formula gives ${result.evaluated}.`;
    }
    return;
  }
  const statedNumber = readDecimal(stated);
  if (statedNumber === null) {
    result.status = 'error';
    result.reason = "The stated value isn't a number, so it can't be checked.";
    return;
  }
  if (!value) {
    result.status = 'fail';
    result.reason =
      evaluated.kind === 'null'
        ? `The line states ${decimalText(statedNumber)}, but its formula uses "${nameOf(calc, evaluated.key)}", which wasn't calculated.`
        : `The line states ${decimalText(statedNumber)}, but its formula gives no value.`;
    return;
  }
  const difference = value.minus(statedNumber);
  result.difference = decimalText(difference);
  const tolerance = line.tolerance ?? calc.tolerance;
  const limit = allowance(tolerance, displayPlaces(line, calc), statedNumber);
  result.status = difference.abs().lte(limit) ? 'pass' : 'fail';
}

function reconcile(
  value: string | null,
  line: Line,
  calc: Calculation
): ExpectedResult {
  const expected = line.expected!;
  const other = readDecimal(expected.value);
  const result: ExpectedResult = {
    value: other ? decimalText(other) : null,
    difference: null,
    within: null,
    ...(expected.source !== undefined && { source: expected.source }),
    ...(expected.reason !== undefined && { reason: expected.reason })
  };
  if (!other || value === null) {
    return result;
  }
  const difference = new Decimal(value).minus(other);
  const limit = allowance(expected.tolerance, displayPlaces(line, calc), other);
  result.difference = decimalText(difference);
  result.within = difference.abs().lte(limit);
  return result;
}

// Primary, else the last total, else the last line.
export function primaryLine(calc: Calculation): string | null {
  const marked = calc.lines.find((l) => l.primary);
  if (marked) {
    return marked.key;
  }
  const totals = calc.lines.filter((l) => lineKind(l, calc) === 'total');
  if (totals.length > 0) {
    return totals[totals.length - 1].key;
  }
  return calc.lines.length > 0 ? calc.lines[calc.lines.length - 1].key : null;
}

// Only for lines or reconciliations that opted in.
function alertsFor(
  calc: Calculation,
  results: LineResult[],
  textProblems: string[]
): CalculationAlert[] {
  const title = calc.title ?? calc.key;
  const about = calc.alertKey ? `${calc.key}:${calc.alertKey}` : calc.key;
  const alerts: CalculationAlert[] = [];
  const lineLevel = (line: Line) => lineAlertLevel(line, calc);
  // Fits the 128-char alert label by shortening the title, never the problem.
  const titled = (what: string) => {
    const room = MAX_ALERT_LABEL - what.length - 2;
    const short =
      title.length <= room
        ? title
        : `${title.slice(0, Math.max(room - 1, 0))}…`;
    return `${short}: ${what}`.slice(0, MAX_ALERT_LABEL);
  };
  const label = (line: Line) => line.label ?? line.key;

  const failed = calc.lines
    .map((line, i) => ({ line, result: results[i] }))
    .filter(({ line, result }) => result.status === 'fail' && lineLevel(line));
  if (failed.length > 0) {
    alerts.push({
      key: `${about}:mismatch`,
      label: titled(
        `${failed.length} line${failed.length === 1 ? " doesn't" : "s don't"} match ${failed.length === 1 ? 'its formula' : 'their formulas'}`
      ),
      level: failed.reduce<AlertLevel | undefined>(
        (level, { line }) => higher(level, lineLevel(line)),
        undefined
      )!,
      origin: 'recount',
      // Non-numeric failures have no difference to give.
      checks: failed.slice(0, MAX_ALERT_CHECKS).map(({ line, result }) =>
        result.difference !== undefined
          ? { target: label(line), value: Number(result.difference) }
          : {
              target:
                `${label(line)}: ${result.reason ?? 'no value to compare'}`.slice(
                  0,
                  256
                )
            }
      )
    });
  }

  // Unreadable formulas and placeholders as one alert; formula errors make it an error.
  const opted = calc.lines.map((line, i) => ({
    line,
    result: results[i],
    level: lineLevel(line)
  }));
  const broken = opted.filter(
    ({ result, level }) => result.status === 'error' && level
  );
  const misnamed = [
    ...opted
      .filter(({ level }) => level)
      .flatMap(({ line, result }) =>
        (result.problems ?? []).map((problem) => ({
          target: `${label(line)}: ${problem}`,
          level: lineLevel(line)
        }))
      ),
    ...(optIn(calc.alerts)
      ? textProblems.map((problem) => ({
          target: problem,
          level: optIn(calc.alerts)
        }))
      : [])
  ];
  if (broken.length > 0 || misnamed.length > 0) {
    const what = [
      broken.length > 0 &&
        `${broken.length} formula${broken.length === 1 ? " couldn't" : "s couldn't"} be evaluated`,
      misnamed.length > 0 &&
        `${misnamed.length} placeholder${misnamed.length === 1 ? ' names' : 's name'} nothing`
    ]
      .filter(Boolean)
      .join(', ');
    alerts.push({
      key: `${about}:unreadable`,
      label: titled(what),
      level:
        broken.length > 0
          ? 'error'
          : misnamed.reduce<AlertLevel | undefined>(
              (level, m) => higher(level, m.level),
              undefined
            )!,
      origin: 'recount',
      checks: [
        ...broken.map(({ line, result }) => ({
          target: `${label(line)}: ${result.reason ?? 'unknown problem'}`
        })),
        ...misnamed.map(({ target }) => ({ target }))
      ]
        .slice(0, MAX_ALERT_CHECKS)
        .map((c) => ({ ...c, target: c.target.slice(0, 256) }))
    });
  }

  const differing = calc.lines
    .map((line, i) => ({ line, result: results[i] }))
    .filter(
      ({ line, result }) =>
        result.expected?.within === false &&
        (optIn(line.expected?.level) ?? lineLevel(line))
    );
  if (differing.length > 0) {
    const sources = [
      ...new Set(
        differing.map(
          ({ result }) => result.expected?.source ?? 'its expected value'
        )
      )
    ];
    alerts.push({
      key: `${about}:expected`,
      label: titled(
        `${differing.length} line${differing.length === 1 ? ' differs' : 's differ'} from ${sources.length === 1 ? sources[0] : 'other systems'}`
      ),
      level: differing.reduce<AlertLevel | undefined>(
        (level, { line }) =>
          higher(level, optIn(line.expected?.level) ?? lineLevel(line)),
        undefined
      )!,
      origin: 'recount',
      checks: differing.slice(0, MAX_ALERT_CHECKS).map(({ line, result }) =>
        result.expected?.difference != null
          ? { target: label(line), value: Number(result.expected.difference) }
          : {
              target:
                `${label(line)}: ${result.expected?.reason ?? 'no value to compare'}`.slice(
                  0,
                  256
                )
            }
      )
    });
  }
  return alerts;
}
