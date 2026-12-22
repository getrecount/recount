// Evaluates a parsed formula with exact decimals. Unusable values never throw;
// they travel up as results, so callers can tell "not calculated" from
// "redacted" from a real error.

import {
  Decimal,
  INPUT_LIMIT,
  MAX_EXPONENT,
  MAX_PLACES,
  RESULT_LIMIT
} from './decimal';
import type { Node } from './formula';

// `name` is what a reason calls it (its label); the key when absent.
export type Operand = (
  | { kind: 'number'; value: Decimal }
  | { kind: 'null' }
  | { kind: 'redacted' }
  | { kind: 'text' }
  | { kind: 'unknown' }
  // A line above whose own value couldn't be worked out.
  | { kind: 'error' }
) & { name?: string };

export type Evaluated =
  | { kind: 'number'; value: Decimal; approximate: boolean }
  | { kind: 'null'; key: string }
  | { kind: 'unverifiable'; key: string }
  | { kind: 'error'; reason: string };

type Bool =
  | { kind: 'boolean'; value: boolean; approximate: boolean }
  | Exclude<Evaluated, { kind: 'number' }>;

type Result = Evaluated | Bool;

// The most serious unusable operand wins, so argument order doesn't matter.
const SEVERITY = { error: 3, unverifiable: 2, null: 1 } as const;

function worst(
  results: Result[]
): Exclude<Evaluated, { kind: 'number' }> | null {
  let found: Exclude<Evaluated, { kind: 'number' }> | null = null;
  for (const r of results) {
    if (r.kind === 'error' || r.kind === 'unverifiable' || r.kind === 'null') {
      if (!found || SEVERITY[r.kind] > SEVERITY[found.kind]) {
        found = r;
      }
    }
  }
  return found;
}

function error(reason: string): Evaluated {
  return { kind: 'error', reason };
}

function number(value: Decimal, approximate: boolean): Evaluated {
  if (value.abs().gte(RESULT_LIMIT)) {
    return error(
      `A result reached ${value.toExponential(3)}, past the limit of 1e30.`
    );
  }
  return { kind: 'number', value, approximate };
}

function isApprox(results: Result[]): boolean {
  return results.some(
    (r) => (r.kind === 'number' || r.kind === 'boolean') && r.approximate
  );
}

function numbers(results: Result[]): Decimal[] {
  return results.map((r) => (r as { value: Decimal }).value);
}

export function evaluate(
  node: Node,
  lookup: (key: string) => Operand
): Evaluated {
  return evalNode(node, lookup) as Evaluated;
}

function evalNode(node: Node, lookup: (key: string) => Operand): Result {
  switch (node.type) {
    case 'number':
      return number(new Decimal(node.value), false);
    case 'string':
      // Only ever inside sum_kind()/sum_tagged(), which are expanded before evaluation.
      return error('Quoted text can only name a kind or a tag.');
    case 'ref': {
      const operand = lookup(node.key);
      const name = operand.name ?? node.key;
      switch (operand.kind) {
        case 'number':
          if (operand.value.abs().gte(INPUT_LIMIT)) {
            return error(
              `"${name}" is ${operand.value.toExponential(3)}, past the 1e15 a formula can use.`
            );
          }
          return number(operand.value, false);
        case 'null':
          return { kind: 'null', key: node.key };
        case 'redacted':
          return { kind: 'unverifiable', key: node.key };
        case 'text':
          return error(`"${name}" isn't a number.`);
        case 'unknown':
          return error(`There's no "${name}" above this line.`);
        case 'error':
          return error(`"${name}" couldn't be evaluated.`);
      }
      break;
    }
    case 'unary': {
      const arg = evalNode(node.arg, lookup);
      const bad = worst([arg]);
      if (bad) {
        return bad;
      }
      if (node.op === 'not') {
        const b = arg as Extract<Bool, { kind: 'boolean' }>;
        return { kind: 'boolean', value: !b.value, approximate: b.approximate };
      }
      const n = arg as Extract<Evaluated, { kind: 'number' }>;
      return number(n.value.neg(), n.approximate);
    }
    case 'binary': {
      if (node.op === 'and' || node.op === 'or') {
        const left = evalNode(node.left, lookup);
        const right = evalNode(node.right, lookup);
        const bad = worst([left, right]);
        if (bad) {
          return bad;
        }
        const [l, r] = [left, right] as Extract<Bool, { kind: 'boolean' }>[];
        return {
          kind: 'boolean',
          value: node.op === 'and' ? l.value && r.value : l.value || r.value,
          approximate: l.approximate || r.approximate
        };
      }
      const left = evalNode(node.left, lookup);
      const right = evalNode(node.right, lookup);
      const bad = worst([left, right]);
      if (bad) {
        return bad;
      }
      const approximate = isApprox([left, right]);
      const [a, b] = numbers([left, right]);
      switch (node.op) {
        case '+':
          return number(a.plus(b), approximate);
        case '-':
          return number(a.minus(b), approximate);
        case '*':
          return number(a.times(b), approximate);
        case '/':
          return b.isZero()
            ? error('Division by zero.')
            : number(a.div(b), approximate);
        case '^':
          return power(a, b, approximate);
        case '<':
          return { kind: 'boolean', value: a.lt(b), approximate };
        case '<=':
          return { kind: 'boolean', value: a.lte(b), approximate };
        case '>':
          return { kind: 'boolean', value: a.gt(b), approximate };
        case '>=':
          return { kind: 'boolean', value: a.gte(b), approximate };
        case '=':
          return { kind: 'boolean', value: a.eq(b), approximate };
        case '<>':
          return { kind: 'boolean', value: !a.eq(b), approximate };
      }
      break;
    }
    case 'call':
      return call(node, lookup);
  }
  return error('The formula couldn’t be evaluated.');
}

function power(
  base: Decimal,
  exponent: Decimal,
  approximate: boolean
): Evaluated {
  if (exponent.isInteger()) {
    if (exponent.abs().gt(MAX_EXPONENT)) {
      return error(
        `An exponent of ${exponent.toString()} is past the limit of ±${MAX_EXPONENT}.`
      );
    }
    if (base.isZero() && exponent.isNeg()) {
      return error('Division by zero (0 to a negative power).');
    }
    // A huge base can still overflow; stop before decimal.js does the work.
    if (!base.isZero() && base.abs().log(10).times(exponent).gte(30)) {
      return error('A power reached past the limit of 1e30.');
    }
    return number(base.pow(exponent), approximate);
  }
  if (!base.gt(0)) {
    return error('A fractional power needs a positive base.');
  }
  if (base.log(10).times(exponent).abs().gte(30)) {
    return error('A power reached past the limit of 1e30.');
  }
  return number(base.pow(exponent), true);
}

function places(value: Decimal, fn: string): number | Evaluated {
  if (!value.isInteger() || value.lt(0) || value.gt(MAX_PLACES)) {
    return error(
      `${fn}() rounds to 0 to ${MAX_PLACES} places, not ${value.toString()}.`
    );
  }
  return value.toNumber();
}

function positiveStep(value: Decimal, fn: string): Decimal | Evaluated {
  if (!value.gt(0)) {
    return error(
      `${fn}() needs a step greater than 0, not ${value.toString()}.`
    );
  }
  return value;
}

function call(
  node: Extract<Node, { type: 'call' }>,
  lookup: (key: string) => Operand
): Result {
  if (node.name === 'if') {
    // Only the branch taken is evaluated, so a null in the other doesn't spread.
    const condition = evalNode(node.args[0], lookup);
    const bad = worst([condition]);
    if (bad) {
      return bad;
    }
    const c = condition as Extract<Bool, { kind: 'boolean' }>;
    const branch = evalNode(node.args[c.value ? 1 : 2], lookup);
    if (branch.kind === 'number' && c.approximate) {
      return { ...branch, approximate: true };
    }
    return branch;
  }
  if (node.name === 'sum_kind' || node.name === 'sum_tagged') {
    return error(`${node.name}() wasn't expanded before evaluation.`);
  }

  const args = node.args.map((a) => evalNode(a, lookup));
  const bad = worst(args);
  if (bad) {
    return bad;
  }
  const approximate = isApprox(args);
  const values = numbers(args);
  const [x, y] = values;

  switch (node.name) {
    case 'min':
      return number(Decimal.min(...values), approximate);
    case 'max':
      return number(Decimal.max(...values), approximate);
    case 'clamp':
      // Exactly MIN(MAX(x, lo), hi), as spreadsheets compute it, even when lo > hi.
      return number(Decimal.min(Decimal.max(x, y), values[2]), approximate);
    case 'abs':
      return number(x.abs(), approximate);
    case 'sum':
      return number(
        values.reduce((total, v) => total.plus(v), new Decimal(0)),
        approximate
      );
    case 'round': {
      const n = places(y, 'round');
      if (typeof n !== 'number') {
        return n;
      }
      // Half away from zero, as a spreadsheet's ROUND does.
      return number(x.toDecimalPlaces(n, Decimal.ROUND_HALF_UP), approximate);
    }
    case 'floor':
    case 'ceil': {
      const step = positiveStep(y ?? new Decimal(1), node.name);
      if (!(step instanceof Decimal)) {
        return step;
      }
      const units = x.div(step);
      const whole = node.name === 'floor' ? units.floor() : units.ceil();
      return number(whole.times(step), approximate);
    }
    case 'mround': {
      const step = positiveStep(y, 'mround');
      if (!(step instanceof Decimal)) {
        return step;
      }
      // To the nearest multiple, halves away from zero, for either sign.
      const units = x.abs().div(step).toDecimalPlaces(0, Decimal.ROUND_HALF_UP);
      return number(units.times(step).times(x.isNeg() ? -1 : 1), approximate);
    }
  }
  return error('The formula couldn’t be evaluated.');
}
