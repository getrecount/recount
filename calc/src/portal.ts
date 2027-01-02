// Strips checks a portal may not see (those that don't opt into alerts) from
// what's sent, so hiding them doesn't rest on the dashboard alone, and drops
// links to spans the portal can't see.

import { isCalculationSide, lineAlertLevel, zeroCoverage } from './calculate';
import type {
  Calculation,
  CalculationSide,
  CheckStatus,
  LineResult,
  StoredCalculationResult
} from './types';

// A computed value, or one agreed not to exist, isn't a check; everything
// else reads as stated.
function neutral(status: CheckStatus): CheckStatus {
  return status === 'computed' || status === 'not_calculated'
    ? status
    : 'stated';
}

function lineForPortal(result: LineResult, calc: Calculation): LineResult {
  const line = calc.lines.find((l) => l.key === result.key);
  if (line && lineAlertLevel(line, calc)) {
    return result;
  }
  // Plus a reconciliation that opted in on its own.
  return {
    key: result.key,
    status: neutral(result.status),
    value: result.value,
    ...(result.formula !== undefined && { formula: result.formula }),
    ...(result.quantity !== undefined && { quantity: result.quantity }),
    ...(result.rate !== undefined && { rate: result.rate }),
    ...(result.times !== undefined && { times: result.times }),
    ...(result.approximate && { approximate: result.approximate }),
    ...(result.expected &&
      line?.expected?.level && { expected: result.expected })
  };
}

function resultForPortal(
  result: StoredCalculationResult,
  calc: Calculation
): StoredCalculationResult {
  const calcOptedIn = calc.alerts === 'warn' || calc.alerts === 'error';
  return {
    ...result,
    lines: result.lines.map((line) => lineForPortal(line, calc)),
    ...(!calcOptedIn && {
      coverage: zeroCoverage(),
      reconciliations: { within: 0, outside: 0, largest: null },
      problems: []
    })
  };
}

// Kept only when the portal sees that span.
function withVisibleSource<T extends { sourceSpan?: string }>(
  item: T,
  visibleSpans: ReadonlySet<string>
): T {
  if (item.sourceSpan === undefined || visibleSpans.has(item.sourceSpan)) {
    return item;
  }
  const { sourceSpan: _hidden, ...rest } = item;
  return rest as T;
}

export function calculationSideForPortal(
  side: unknown,
  visibleSpans: ReadonlySet<string>
): unknown {
  if (!isCalculationSide(side)) {
    return side;
  }
  // The alert key is the team's own, as a span alert's is.
  const calculations = side.calculations.map(({ alertKey: _, ...calc }) => ({
    ...calc,
    ...(calc.inputs && {
      inputs: calc.inputs.map((i) => withVisibleSource(i, visibleSpans))
    }),
    lines: calc.lines.map((l) => withVisibleSource(l, visibleSpans))
  }));
  const portalSide: CalculationSide = { ...side, calculations };
  if (side.results) {
    portalSide.results = side.results
      .slice(0, side.calculations.length)
      .map((result, i) => resultForPortal(result, side.calculations[i]));
  }
  return portalSide;
}
