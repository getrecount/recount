import assert from 'node:assert/strict';
import { describe, it } from 'vitest';
import type { RecordRow } from 'db';

import {
  describeRecord,
  describeRecordScope,
  describeSource,
  RecordsAccumulator
} from './records';

const row = (
  values: Record<string, unknown>,
  extra: Partial<RecordRow> = {}
): RecordRow => ({
  trace: 't1',
  childOrder: 1,
  item: 1,
  date: '2026-09-30',
  dateCreated: '2026-09-30T00:00:00.000Z',
  name: 'w',
  environment: null,
  status: null,
  recordSetVersion: 1,
  values,
  problems: null,
  alerts: null,
  live: false,
  ...extra
});

describe('RecordsAccumulator', () => {
  it('totals exactly and counts runs and coverage', () => {
    const cost = { field: 'cost', label: 'Cost', type: 'money' as const };
    const acc = new RecordsAccumulator([cost], [cost], (r, f) => r.values[f]);
    acc.add(row({ cost: '0.10' }));
    acc.add(
      row({ cost: '0.20' }, { trace: 't2', problems: { cost: 'ambiguous' } })
    );
    acc.add(
      row(
        { cost: null },
        {
          trace: 't2',
          childOrder: 2,
          alerts: [{ status: 'warn', reason: 'x' }],
          recordSetVersion: 2
        }
      )
    );
    assert.equal(acc.total, 3);
    assert.deepEqual(acc.totals(), [
      { field: 'cost', label: 'Cost', type: 'money', value: '0.30' }
    ]);
    assert.deepEqual(acc.integrity(), {
      records: 3,
      traces: 2,
      withProblems: 1,
      withAlerts: 1,
      coverage: [{ field: 'cost', label: 'Cost', supplied: 2 }]
    });
    assert.deepEqual(acc.definitionVersions(), [1, 2]);
  });

  it("moves its runs into a report's shared set, keeping their count", () => {
    const acc = new RecordsAccumulator([], [], (r, f) => r.values[f]);
    acc.add(row({}, { trace: 't1' }));
    acc.add(row({}, { trace: 't2' }));
    const shared = new Set(['t2', 't3']);
    acc.moveTraceIdsInto(shared);
    assert.deepEqual([...shared].sort(), ['t1', 't2', 't3']);
    assert.equal(acc.traceIds.size, 0);
    assert.equal(acc.traces, 2);
    assert.equal(acc.integrity().traces, 2);
    assert.throws(() => acc.add(row({})), /after their runs were moved/);
  });
});

describe('plain-language descriptions', () => {
  it('describes sources', () => {
    assert.equal(
      describeSource({ kind: 'metadata', key: 'Quote ID' }),
      'Run metadata “Quote ID”'
    );
    assert.equal(
      describeSource({
        kind: 'table',
        span: 'Reference price',
        row: { index: 0 },
        column: 'Benchmark price ($)'
      }),
      'Table “Reference price”, row 1, column “Benchmark price ($)”'
    );
    assert.equal(
      describeSource({ kind: 'json', span: 'Plan', path: '/annualCost' }),
      'Step “Plan”, output /annualCost'
    );
    assert.equal(
      describeSource({ kind: 'calculation', span: '$self' }),
      'The record’s own calculation, its headline line'
    );
    assert.equal(
      describeSource({
        kind: 'calculation',
        span: 'Plan',
        calculation: 'reference',
        line: 'pct',
        value: 'check'
      }),
      'Calculation in “Plan” “reference”, line “pct”, whether it passed its check'
    );
    assert.equal(
      describeSource({ kind: 'builtin', field: 'time' }),
      'When the run started'
    );
  });

  it('describes what a record is and where records come from', () => {
    const base = { scope: [], fields: [], retention: '2y' as const };
    assert.equal(
      describeRecord({ ...base, grain: { kind: 'trace' } }),
      'One record per run.'
    );
    assert.equal(
      describeRecord({
        ...base,
        grain: { kind: 'child', groupSpan: 'Compared plans' }
      }),
      'One record per item under “Compared plans” in each run, or one for a run with none.'
    );
    assert.equal(
      describeRecordScope({
        ...base,
        grain: { kind: 'trace' },
        scope: [
          { field: 'name', op: 'is', value: 'Postcode comparison' },
          { field: 'environment', op: 'is', value: 'production' }
        ]
      }),
      'The “Postcode comparison” workflow and the production environment.'
    );
  });
});
