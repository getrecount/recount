import assert from 'node:assert/strict';
import { describe, it } from 'vitest';

import { exception, rollup } from './fixtures';
import {
  aggregate,
  filterPeriod,
  groupKey,
  groupPeriod,
  percentile,
  type PeriodData
} from './metrics';

describe('percentile', () => {
  // Expected values are what Postgres returns for
  // percentile_cont(p) WITHIN GROUP (ORDER BY x)::int.
  it('interpolates like percentile_cont', () => {
    assert.equal(percentile([100, 200, 300], 0.95), 290);
    assert.equal(percentile([100, 200, 300], 0.5), 200);
    assert.equal(percentile([1000, 2000, 3000, 4000], 0.95), 3850);
    assert.equal(percentile([7], 0.95), 7);
    assert.equal(percentile([], 0.5), null);
  });

  it('rounds halves to even, as Postgres casts float to int', () => {
    assert.equal(percentile([1, 2], 0.5), 2); // 1.5
    assert.equal(percentile([2, 3], 0.5), 2); // 2.5
    assert.equal(percentile([3, 4], 0.5), 4); // 3.5
  });
});

describe('aggregate', () => {
  const data: PeriodData = {
    rollups: [
      rollup({
        date: '2026-09-01',
        name: 'invoice',
        durations: [100, 300],
        errorTraces: 1
      }),
      rollup({
        date: '2026-09-03',
        name: 'invoice',
        durations: [200],
        warnTraces: 1
      }),
      rollup({
        date: '2026-09-03',
        name: 'email',
        environment: null,
        totalTraces: 2,
        durations: [400]
      })
    ],
    exceptions: [
      exception({
        trace: 't1',
        dateCreated: '2026-09-01T10:00:00.000Z',
        reasons: [{ status: 'error', reason: 'Boom' }]
      }),
      exception({
        trace: 't2',
        dateCreated: '2026-09-03T10:00:00.000Z',
        reasons: [{ status: 'warn', reason: 'Slow' }]
      })
    ]
  };

  it('counts runs, failures, warnings and successes', () => {
    assert.equal(aggregate('count', data), 5);
    assert.equal(aggregate('error_count', data), 1);
    assert.equal(aggregate('warn_count', data), 1);
    assert.equal(aggregate('successful_count', data), 4);
    assert.equal(aggregate('error_rate', data), 0.2);
    assert.equal(aggregate('warn_rate', data), 0.2);
    assert.equal(aggregate('success_rate', data), 0.8);
  });

  it('computes durations over every run with a duration', () => {
    assert.equal(aggregate('p50_duration', data), 250);
    assert.equal(aggregate('p95_duration', data), 385);
    assert.equal(aggregate('avg_duration', data), 250);
  });

  it('counts active days and workflows, and the last run date', () => {
    assert.equal(aggregate('active_days', data), 2);
    assert.equal(aggregate('active_workflows', data), 2);
    assert.equal(aggregate('last_seen', data), '2026-09-03');
  });

  it('returns null rates and durations for a period with no runs', () => {
    const empty = { rollups: [], exceptions: [] };
    assert.equal(aggregate('count', empty), 0);
    assert.equal(aggregate('error_rate', empty), null);
    assert.equal(aggregate('p95_duration', empty), null);
    assert.equal(aggregate('last_seen', empty), null);
  });

  it('counts distinct error reasons, and those not seen before', () => {
    const previous: PeriodData = {
      rollups: [],
      exceptions: [
        exception({
          trace: 't0',
          dateCreated: '2026-08-20T10:00:00.000Z',
          reasons: [{ status: 'error', reason: 'Old' }]
        })
      ]
    };
    assert.equal(aggregate('distinct_error_reasons', data), 1);
    assert.equal(aggregate('new_error_reasons', data, previous), 1);
    assert.equal(aggregate('new_error_reasons', previous, data), 1);
  });
});

describe('filters and grouping', () => {
  const data: PeriodData = {
    rollups: [
      rollup({
        date: '2026-09-01',
        name: 'Invoice processing',
        durations: [1]
      }),
      rollup({
        date: '2026-09-02',
        name: 'Email triage',
        environment: 'staging',
        durations: [1]
      })
    ],
    exceptions: []
  };

  it('matches names exactly or case-insensitively by substring', () => {
    assert.equal(
      filterPeriod(data, [{ field: 'name', op: 'contains', value: 'INVOICE' }])
        .rollups.length,
      1
    );
    assert.equal(
      filterPeriod(data, [{ field: 'name', op: 'is', value: 'invoice' }])
        .rollups.length,
      0
    );
  });

  it('filters by environment and combines filters with AND', () => {
    assert.equal(
      filterPeriod(data, [
        { field: 'environment', op: 'is', value: 'staging' },
        { field: 'name', op: 'contains', value: 'email' }
      ]).rollups.length,
      1
    );
  });

  it('buckets by week (Monday) and month', () => {
    const row = { date: '2026-09-27', name: 'x', environment: null };
    assert.equal(groupKey(row, { time: 'week' }), '2026-09-21');
    assert.equal(groupKey(row, { time: 'month' }), '2026-09-01');
    assert.equal(groupKey(row, 'environment'), '');
  });

  it('groups rows by workflow', () => {
    const groups = groupPeriod(data, 'name');
    assert.deepEqual([...groups.keys()].sort(), [
      'Email triage',
      'Invoice processing'
    ]);
  });
});
