import assert from 'node:assert/strict';
import { describe, it } from 'vitest';

import {
  computeReport,
  type BlockResult,
  type ReportSnapshot
} from './compute';
import { DEFAULT_TEMPLATES, defaultTemplate } from './defaults';
import { sampleData } from './fixtures';
import type { PeriodData } from './metrics';
import { resolvePeriod } from './periods';

const TODAY = '2026-10-01';

const EMPTY: PeriodData = { rollups: [], exceptions: [] };

function run(
  key: (typeof DEFAULT_TEMPLATES)[number]['key'],
  data: 'sample' | 'empty' | 'went quiet'
): ReportSnapshot {
  const { definition } = defaultTemplate(key);
  const periods = resolvePeriod(definition.period, TODAY);
  const current = data === 'sample' ? sampleData(periods.current, 1.1) : EMPTY;
  const previous = data === 'empty' ? EMPTY : sampleData(periods.previous, 1);
  return computeReport({ definition, periods, current, previous });
}

// Every string a reader could see, and every number, in a snapshot.
function leaves(value: unknown, path = ''): [string, unknown][] {
  if (value === null || typeof value !== 'object') {
    return [[path, value]];
  }
  return Object.entries(value).flatMap(([k, v]) => leaves(v, `${path}.${k}`));
}

describe('default templates', () => {
  it('have unique keys, and unique block ids within each', () => {
    const keys = DEFAULT_TEMPLATES.map((t) => t.key);
    assert.equal(new Set(keys).size, keys.length);
    for (const t of DEFAULT_TEMPLATES) {
      const ids = t.definition.blocks.map((b) => b.id);
      assert.equal(new Set(ids).size, ids.length, t.key);
    }
  });

  for (const { key } of DEFAULT_TEMPLATES) {
    for (const data of ['sample', 'empty', 'went quiet'] as const) {
      it(`${key} computes cleanly with ${data} data`, () => {
        const snapshot = run(key, data);
        for (const [path, leaf] of leaves(snapshot)) {
          if (typeof leaf === 'string') {
            assert.doesNotMatch(
              leaf,
              /\{\{|\}\}/,
              `unfilled variable at ${path}`
            );
            assert.doesNotMatch(leaf, /undefined|NaN|Infinity|\bnull\b/, path);
          }
          if (typeof leaf === 'number') {
            assert.ok(Number.isFinite(leaf), `non-finite number at ${path}`);
          }
          assert.notEqual(leaf, undefined, path);
        }
        // Stable output: the same inputs hash the same.
        assert.equal(JSON.stringify(run(key, data)), JSON.stringify(snapshot));
      });
    }
  }

  it('Monthly health covers last month against the month before', () => {
    const snapshot = run('monthly_health', 'sample');
    assert.equal(snapshot.period.label, 'September 2026');
    assert.equal(snapshot.previousPeriod.label, 'August 2026');
    assert.deepEqual(
      snapshot.blocks.map((b) => b.type),
      [
        'cover',
        'summary',
        'needs_attention',
        'kpis',
        'chart',
        'table',
        'table',
        'changes'
      ]
    );
  });

  it('Monthly health ranks workflows by failure rate and flags the failing ones', () => {
    const snapshot = run('monthly_health', 'sample');
    const table = snapshot.blocks.find(
      (b) => b.id === 'by-failure-rate'
    ) as Extract<BlockResult, { type: 'table' }>;
    assert.ok(table.result.grouped);
    const rates = table.result.rows.map((r) => r.values[1].value as number);
    assert.deepEqual(
      rates,
      [...rates].sort((a, b) => b - a)
    );
    const attention = snapshot.blocks.find(
      (b) => b.type === 'needs_attention'
    ) as Extract<BlockResult, { type: 'needs_attention' }>;
    const failing = table.result.rows
      .filter((r) => (r.values[1].value as number) >= 0.01)
      .map((r) => r.label);
    assert.ok(failing.length > 0);
    for (const name of failing) {
      assert.ok(
        attention.items.some((i) =>
          i.title.startsWith(`${name}: Failure rate`)
        ),
        `${name} not flagged: ${JSON.stringify(attention.items)}`
      );
    }
  });

  it('Exceptions log lists every failed run, oldest first, and no warnings', () => {
    const snapshot = run('exceptions_log', 'sample');
    const failures = snapshot.blocks.find(
      (b) => b.id === 'failures'
    ) as Extract<BlockResult, { type: 'exceptions' }>;
    const warnings = snapshot.blocks.find(
      (b) => b.id === 'warnings'
    ) as Extract<BlockResult, { type: 'exceptions' }>;
    assert.equal(failures.affected?.length, failures.runs);
    const times = failures.affected!.map((r) => r.dateCreated);
    assert.deepEqual(times, [...times].sort());
    assert.equal(warnings.affected, null);
    assert.ok(warnings.runs > 0);
  });

  it('Activity log lists every workflow by runs, with its last run, and a bar per week', () => {
    const snapshot = run('activity_record', 'sample');
    const table = snapshot.blocks.find(
      (b) => b.id === 'by-workflow'
    ) as Extract<BlockResult, { type: 'table' }>;
    assert.ok(table.result.grouped);
    assert.deepEqual(
      table.result.rows.map((r) => [r.label, r.values[2].value]),
      [
        ['Email triage', '2026-09-30'],
        ['Invoice processing', '2026-09-30'],
        ['Lead enrichment', '2026-09-30'],
        ['Meeting notes', '2026-09-30']
      ]
    );
    const weekly = snapshot.blocks.find((b) => b.id === 'weekly') as Extract<
      BlockResult,
      { type: 'chart' }
    >;
    assert.ok(weekly.result.grouped);
    // September 2026 touches five Monday-starting weeks.
    assert.deepEqual(
      weekly.result.rows.map((r) => r.key),
      ['2026-08-31', '2026-09-07', '2026-09-14', '2026-09-21', '2026-09-28']
    );
  });

  it('Weekly team digest covers the Monday-to-Sunday week before', () => {
    const snapshot = run('team_digest', 'sample');
    assert.deepEqual(
      { start: snapshot.period.start, end: snapshot.period.end },
      { start: '2026-09-21', end: '2026-09-27' }
    );
  });

  it('a project that went quiet says so once, in every template with Needs attention', () => {
    for (const key of ['monthly_health', 'team_digest'] as const) {
      const attention = run(key, 'went quiet').blocks.find(
        (b) => b.type === 'needs_attention'
      ) as Extract<BlockResult, { type: 'needs_attention' }>;
      assert.deepEqual(
        attention.items.map((i) => i.title),
        ['No runs at all this period'],
        key
      );
    }
  });
});
