// Row builders for the engine's tests.

import { createHash } from 'node:crypto';

import type { ExceptionRow, PeriodData, RollupRow } from './metrics';
import { eachDay, type DateRange } from './periods';

export function rollup(
  partial: Partial<RollupRow> & { date: string; name: string }
): RollupRow {
  const durations = partial.durations ?? [];
  return {
    environment: 'production',
    totalTraces: durations.length,
    errorTraces: 0,
    warnTraces: 0,
    durationSumMs: durations.reduce((a, b) => a + b, 0),
    durations,
    errorReasons: {},
    ...partial
  };
}

export function exception(
  partial: Partial<ExceptionRow> & {
    trace: string;
    dateCreated: string;
    reasons: ExceptionRow['reasons'];
  }
): ExceptionRow {
  return {
    date: partial.dateCreated.slice(0, 10),
    name: 'invoice',
    environment: 'production',
    status: partial.reasons.some((r) => r.status === 'error')
      ? 'error'
      : 'warn',
    ...partial
  };
}

function sampleTraceId(seed: string): string {
  const hex = createHash('sha256').update(seed).digest('hex');
  return [0, 8, 12, 16, 20]
    .map((start, i, starts) => hex.slice(start, starts[i + 1] ?? 32))
    .join('-');
}

// Roughly what a real project sends.
export function sampleData(range: DateRange, scale: number): PeriodData {
  const workflows = [
    {
      name: 'Invoice processing',
      environment: 'production',
      runs: 12,
      failEvery: 4
    },
    { name: 'Email triage', environment: 'production', runs: 20, failEvery: 0 },
    {
      name: 'Lead enrichment',
      environment: 'production',
      runs: 5,
      failEvery: 9
    },
    { name: 'Meeting notes', environment: 'staging', runs: 2, failEvery: 0 }
  ];
  const rollups = [];
  const exceptions = [];
  for (const [d, date] of eachDay(range).entries()) {
    for (const [w, wf] of workflows.entries()) {
      const runs = Math.max(1, Math.round(wf.runs * scale));
      const errors = wf.failEvery && d % wf.failEvery === 0 ? 1 : 0;
      const warns = w === 0 && d % 5 === 1 ? 1 : 0;
      rollups.push(
        rollup({
          date,
          name: wf.name,
          environment: wf.environment,
          durations: Array.from(
            { length: runs },
            (_, i) => 200 + i * 37 + w * 400
          ),
          errorTraces: errors,
          warnTraces: warns,
          errorReasons: errors ? { [`${wf.name} error`]: 1 } : {}
        })
      );
      if (errors) {
        exceptions.push(
          exception({
            trace: sampleTraceId(`${date}-${w}-e`),
            dateCreated: `${date}T0${w}:00:00.000Z`,
            name: wf.name,
            environment: wf.environment,
            reasons: [{ status: 'error', reason: `${wf.name} error` }]
          })
        );
      }
      if (warns) {
        exceptions.push(
          exception({
            trace: sampleTraceId(`${date}-${w}-w`),
            dateCreated: `${date}T1${w}:00:00.000Z`,
            name: wf.name,
            environment: wf.environment,
            reasons: [{ status: 'warn', reason: 'Low-confidence extraction' }]
          })
        );
      }
    }
  }
  return { rollups, exceptions };
}
