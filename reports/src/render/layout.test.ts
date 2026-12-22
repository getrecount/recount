import assert from 'node:assert/strict';
import { describe, it } from 'vitest';

import type { SeriesValue } from '../engine/compute';
import {
  attentionTag,
  changeTag,
  describeComparison,
  describePrevious,
  describeTile,
  formatDay,
  formatShortDate,
  formatShortTimestamp,
  formatTimestamp,
  groupColumnTitle,
  isPartialBucket,
  isShown,
  parseText,
  reportCode,
  shortHash,
  shortId
} from './layout';

function value(partial: Partial<SeriesValue>): SeriesValue {
  return {
    aggregate: 'count',
    label: 'Runs',
    value: 0,
    status: 'ok',
    ...partial
  } as SeriesValue;
}

const SEPTEMBER = { start: '2026-09-01', end: '2026-09-30' };

describe('times and IDs', () => {
  it('shows times in the report timezone, across DST', () => {
    assert.equal(
      formatTimestamp('2026-09-01T08:14:00.000Z', 'Europe/London'),
      '1 Sep 2026, 09:14'
    );
    assert.equal(
      formatTimestamp('2026-12-01T08:14:00.000Z', 'Europe/London'),
      '1 Dec 2026, 08:14'
    );
    assert.equal(
      formatShortTimestamp('2026-09-30T23:30:00.000Z', 'Australia/Sydney'),
      '1 Oct 09:30'
    );
  });

  it('reads a local date as that date wherever it renders', () => {
    assert.equal(formatShortDate('2026-09-01'), '1 Sep');
    assert.equal(formatShortDate('2026-09-01', true), '1 Sep 2026');
  });

  it('dates an instant by its day in the report timezone', () => {
    // 23:30 UTC on 31 August is already 1 September in Sydney.
    const iso = '2026-08-31T23:30:00.000Z';
    assert.equal(formatDay(iso, 'Australia/Sydney'), '1 Sep');
    assert.equal(formatDay(iso, 'Europe/London', true), '1 Sep 2026');
  });

  it('derives the printed report ID from the UUID and period', () => {
    assert.equal(
      reportCode('7c1f3a92-5e04-4b8d-9a61-2f0c8d4e1b37', '2026-09-01'),
      'R-2609-FGFKN4'
    );
    // Only the first 30 bits count; the rest of the UUID doesn't change it.
    assert.equal(
      reportCode('00000000-ffff-4fff-8fff-ffffffffffff', '2026-03-01'),
      'R-2603-000000'
    );
    assert.equal(
      reportCode('ffffffff-0000-4000-8000-000000000000', '2026-03-01'),
      'R-2603-ZZZZZZ'
    );
  });

  it('shortens IDs and hashes', () => {
    assert.equal(shortId('7c1f3a92-5e04-4b8d-9a61-2f0c8d4e1b37'), '7c1f3a92');
    assert.equal(
      shortHash('a'.repeat(8) + 'x'.repeat(48) + 'b'.repeat(8)),
      'aaaaaaaa…bbbbbbbb'
    );
    assert.equal(shortHash('abc'), 'abc');
  });
});

describe('layout decisions', () => {
  it('titles the first column by what rows are grouped by', () => {
    assert.equal(groupColumnTitle('name'), 'Workflow');
    assert.equal(groupColumnTitle('environment'), 'Environment');
    assert.equal(groupColumnTitle({ time: 'week' }), 'Week');
  });

  it('marks weeks and months the period only partly covers', () => {
    const week = { time: 'week' } as const;
    assert.equal(isPartialBucket('2026-08-31', week, SEPTEMBER), true);
    assert.equal(isPartialBucket('2026-09-07', week, SEPTEMBER), false);
    assert.equal(isPartialBucket('2026-09-28', week, SEPTEMBER), true);
    assert.equal(
      isPartialBucket('2026-09-01', { time: 'month' }, SEPTEMBER),
      false
    );
    assert.equal(
      isPartialBucket(
        '2026-09-01',
        { time: 'month' },
        { start: '2026-09-01', end: '2026-09-15' }
      ),
      true
    );
    assert.equal(
      isPartialBucket('2026-09-01', { time: 'day' }, SEPTEMBER),
      false
    );
    assert.equal(isPartialBucket('Invoice', 'name', SEPTEMBER), false);
  });

  it('hides tables with a single row, but never an empty section', () => {
    const table = (rows: number) =>
      ({
        id: 't',
        type: 'table',
        title: 'T',
        result: {
          grouped: true,
          groupBy: 'environment',
          columns: [],
          rows: Array.from({ length: rows }, (_, i) => ({
            key: `${i}`,
            label: `${i}`,
            values: []
          })),
          more: null,
          hiddenBreaches: []
        }
      }) as never;
    assert.equal(isShown(table(0)), false);
    assert.equal(isShown(table(1)), false);
    assert.equal(isShown(table(2)), true);
    assert.equal(
      isShown({ id: 'c', type: 'changes', title: null, items: [] } as never),
      true
    );
  });
});

describe('wording', () => {
  it('describes a KPI against the previous period', () => {
    assert.equal(
      describeComparison(
        value({ value: 18420, previous: 16446, change: 0.12 })
      ),
      'Up 12.0% from 16,446'
    );
    assert.equal(
      describeComparison(value({ value: 5, previous: 5, change: 0 })),
      'Unchanged from 5'
    );
    assert.equal(
      describeComparison(value({ value: 3, previous: 0, change: null })),
      'Up from 0'
    );
    assert.equal(
      describeComparison(
        value({
          aggregate: 'error_rate',
          value: 0.021,
          previous: 0.009,
          change: 1.33
        })
      ),
      'Up from 0.9%'
    );
    assert.equal(
      describeComparison(
        value({
          aggregate: 'p95_duration',
          value: 42600,
          previous: 48100,
          change: -0.11
        })
      ),
      'Down from 48.1s'
    );
    assert.equal(describeComparison(value({ value: 3 })), '');
    assert.equal(describeComparison(value({ value: 3, previous: null })), '');
    assert.equal(describeComparison(value({ value: null, previous: 3 })), '');
  });

  it('says when a tile has no previous period, unless it opted out', () => {
    const tile = { ...value({ value: 10 }), compare: true };
    assert.equal(describeTile(tile, false), 'No previous period');
    assert.equal(describeTile({ ...tile, compare: false }, false), '');
    assert.equal(
      describeTile({ ...tile, previous: 8, change: 0.25 }, true),
      'Up 25.0% from 8'
    );
  });

  it('describes a table cell against the previous period', () => {
    assert.equal(
      describePrevious(
        value({ aggregate: 'error_rate', value: 0.02, previous: 0.009 })
      ),
      'from 0.9%'
    );
    assert.equal(describePrevious(value({ value: 3 })), '');
  });

  it('tags attention items and changes', () => {
    const item = (kind: string, severity: string) =>
      ({ kind, severity, title: '', detail: '' }) as never;
    assert.equal(attentionTag(item('threshold', 'critical')), 'Critical');
    assert.equal(attentionTag(item('threshold', 'warn')), 'Above threshold');
    assert.equal(attentionTag(item('stopped', 'critical')), 'Stopped running');
    const change = (kind: string, change: string, count?: number) =>
      ({ kind, change, name: '', detail: '', count }) as never;
    assert.equal(changeTag(change('workflow', 'gone')), 'Stopped workflow');
    assert.equal(changeTag(change('environment', 'new')), 'New environment');
    assert.equal(changeTag(change('error_reason', 'gone')), 'Error resolved');
    assert.equal(changeTag(change('workflow', 'gone', 4)), 'Stopped workflows');
  });

  it('reads paragraphs and bullet lists from text blocks', () => {
    assert.deepEqual(
      parseText('First line\ncontinues.\n\n- one\n* two\n\n\n  \nLast.'),
      [
        { type: 'paragraph', text: 'First line continues.' },
        { type: 'bullets', items: ['one', 'two'] },
        { type: 'paragraph', text: 'Last.' }
      ]
    );
    assert.deepEqual(parseText(''), []);
    assert.deepEqual(parseText('- one\nnot a bullet'), [
      { type: 'paragraph', text: '- one not a bullet' }
    ]);
  });
});
