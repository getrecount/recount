import { describe, it, expect } from 'vitest';

import {
  describeCoverage,
  describeGrain,
  formatRecordValue,
  lastDays,
  recordTitle
} from './recordFormat';
import type { RecordDetail, VisibleField } from '@/types/record';

describe('formatRecordValue', () => {
  it.each([
    ['6585.00', 'money', '$6,585.00'],
    ['-0.1', 'money', '−$0.10'],
    ['-0.10', 'percent', '−10.0%'],
    ['1234567.5', 'number', '1,234,567.5'],
    [{ __redacted: true }, 'text', 'Redacted'],
    [null, 'text', '—'],
    [true, 'boolean', 'Yes']
  ] as const)('shows %j as a %s: %s', (value, type, shown) => {
    expect(formatRecordValue(value, type)).toBe(shown);
  });

  it.each([
    ['511.46', 'money', 2, '$511.46'],
    ['1290', 'money', 0, '$1,290'],
    ['1.4003', 'money', 4, '$1.4003'],
    ['365', 'number', 0, '365'],
    ['0.1026', 'percent', 2, '10.26%'],
    ['0.10', 'percent', 0, '10%'],
    ['-0.0120', 'percent', 2, '−1.20%'],
    ['12.50', 'percent', 0, '1,250%'],
    // Kept from before the rounding was set: rounded as it's shown.
    ['511.459575', 'money', 2, '$511.46'],
    ['-2.345', 'number', 2, '−2.35'],
    ['0.102549', 'percent', 2, '10.25%'],
    ['-0.00004', 'percent', 2, '0.00%']
  ] as const)(
    'shows %j as a %s rounded to %i places: %s',
    (value, type, places, shown) => {
      expect(formatRecordValue(value, type, undefined, places)).toBe(shown);
    }
  );
});

describe('lastDays', () => {
  const now = new Date('2026-10-14T15:30:00Z');

  it("ends today in the project's timezone", () => {
    // Already the 15th in Melbourne, still the 14th in London.
    expect(lastDays(30, 'Australia/Melbourne', now)).toEqual({
      start: '2026-09-16',
      end: '2026-10-15'
    });
    expect(lastDays(30, 'Europe/London', now)).toEqual({
      start: '2026-09-15',
      end: '2026-10-14'
    });
  });

  it('crosses months and years', () => {
    expect(lastDays(3, 'UTC', new Date('2026-01-01T12:00:00Z'))).toEqual({
      start: '2025-12-30',
      end: '2026-01-01'
    });
  });
});

describe('describeCoverage and describeGrain', () => {
  it('reads as a reader would say it', () => {
    expect(describeCoverage(0, 4212)).toBe('None of 4,212');
    expect(describeCoverage(14, 20)).toBe('14 of 20');
    expect(describeGrain({ kind: 'trace' })).toBe('Trace');
    expect(describeGrain({ kind: 'child', groupSpan: 'Line items' })).toBe(
      'Item in step "Line items"'
    );
  });
});

describe('recordTitle', () => {
  const field = (key: string, type: VisibleField['type']): VisibleField => ({
    key,
    label: key,
    description: '',
    group: 'input',
    type
  });
  const detail = (
    values: Record<string, unknown>,
    item: number | null = null
  ): RecordDetail =>
    ({
      recordSet: { id: 'set-1', name: 'Orders', grain: { kind: 'trace' } },
      fields: [
        field('run_id', 'id'),
        field('customer', 'text'),
        field('order_id', 'id')
      ],
      record: { trace: 'trace-1', item, values },
      trace: null,
      includedIn: []
    }) as unknown as RecordDetail;

  it("is the record's first ID other than its run's", () => {
    expect(
      recordTitle(detail({ run_id: 'trace-1', order_id: 'ORD-20930' }))
    ).toBe('ORD-20930');
  });

  it('names the item, for a row per item', () => {
    expect(recordTitle(detail({ order_id: 'ORD-20930' }, 2))).toBe(
      'ORD-20930 · Item 2'
    );
  });

  it('is "Record" without an ID of its own', () => {
    expect(recordTitle(detail({ run_id: 'trace-1', order_id: null }))).toBe(
      'Record'
    );
  });
});
