// Evaluates a table span's calculations at persist time. Results are stored
// beside their calculations with the evaluator version and never recomputed.
// Rows aren't stored: readers draw them.

import {
  drawCalculation,
  evaluateCalculation,
  isCalculationSide,
  storedResult,
  toTableSection,
  unevaluatedResult,
  type Calculation,
  type CalculationResult,
  type StoredCalculationResult
} from 'calc';

import logger from './logger';

// Like an SDK alert, already decided and marked as Recount's own.
export type CalculationSpanAlert = {
  key: string;
  label: string;
  level: 'warn' | 'error';
  status: 'warn' | 'error';
  checks: { target: string; value?: number }[];
  origin: 'recount';
};

// Stored when the evaluator itself throws (a Recount bug): formula lines become
// errors with reason "internal", the rest are kept as stated.
function internalFailure(calc: Calculation): CalculationResult {
  return {
    ...unevaluatedResult(calc, 'internal'),
    problems: ['The calculation couldn’t be evaluated (internal error).']
  };
}

function evaluateSide(side: unknown): {
  side: unknown;
  alerts: CalculationSpanAlert[];
} {
  if (!isCalculationSide(side)) {
    return { side, alerts: [] };
  }
  const alerts: CalculationSpanAlert[] = [];
  const results: StoredCalculationResult[] = side.calculations.map((calc) => {
    let result: CalculationResult;
    try {
      result = evaluateCalculation(calc);
    } catch (err) {
      logger.error('Calculation evaluation failed', {
        err,
        calculation: calc.key
      });
      result = internalFailure(calc);
    }
    for (const alert of result.alerts) {
      alerts.push({ ...alert, status: alert.level });
    }
    const { alerts: _alerts, ...stored } = result;
    return stored;
  });
  return { side: { ...side, results }, alerts };
}

// Spans without calculations pass through untouched.
export function evaluateTableSpan(input: unknown, output: unknown) {
  const evaluatedInput = evaluateSide(input);
  const evaluatedOutput = evaluateSide(output);
  return {
    input: evaluatedInput.side,
    output: evaluatedOutput.side,
    alerts: [...evaluatedInput.alerts, ...evaluatedOutput.alerts]
  };
}

// For readers that don't draw (MCP): calculations rendered as the dashboard
// shows them, from stored results.
function drawSide(side: unknown): unknown {
  if (!isCalculationSide(side)) {
    return side;
  }
  const drawn = side.calculations.map((calc, i) => {
    const picture = drawCalculation(calc, storedResult(side, i), {
      showChecks: true
    });
    const { title, rows } = toTableSection(picture);
    return { key: calc.key, title, columns: picture.columns, rows };
  });
  return { ...side, drawn };
}

export function withDrawnCalculations<
  S extends { type?: string; input?: unknown; output?: unknown }
>(span: S): S {
  if (span.type !== 'table') {
    return span;
  }
  return {
    ...span,
    input: drawSide(span.input),
    output: drawSide(span.output)
  };
}
