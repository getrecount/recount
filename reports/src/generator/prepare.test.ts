import assert from 'node:assert/strict';
import { describe, it } from 'vitest';

import { defaultTemplate } from '../engine/defaults';
import { reportKeys } from './generate';
import {
  canonicalJson,
  describeScope,
  expiryFor,
  periodFor,
  periodsFromRow,
  readiness,
  sha256,
  verifyAddress
} from './prepare';

const monthly = defaultTemplate('monthly_health').definition;
const weekly = defaultTemplate('team_digest').definition;

describe('report periods', () => {
  it('covers the previous month in the project timezone', () => {
    // 1 Oct 00:30 in Sydney is still 30 Sep in UTC.
    const period = periodFor(
      monthly,
      new Date('2026-09-30T14:30:00Z'),
      'Australia/Sydney'
    );
    assert.deepEqual(period.current, {
      start: '2026-09-01',
      end: '2026-09-30'
    });
    // Sydney is UTC+10 on both 1 Sep and 1 Oct (DST starts 4 Oct 2026).
    assert.equal(period.start.toISOString(), '2026-08-31T14:00:00.000Z');
    assert.equal(period.end.toISOString(), '2026-09-30T14:00:00.000Z');
  });

  it('reads the same dates back from the stored row', () => {
    for (const [definition, now, timezone] of [
      [monthly, '2026-10-01T06:00:00Z', 'Europe/London'],
      [weekly, '2026-09-28T02:00:00Z', 'America/New_York'],
      [monthly, '2026-04-01T00:30:00Z', 'Pacific/Auckland'],
      // Periods that run to today, which end on their last day.
      [
        { ...monthly, period: { kind: 'this_month' } },
        '2026-10-03T09:00:00Z',
        'Europe/London'
      ],
      [
        { ...weekly, period: { kind: 'this_week' } },
        '2026-09-30T09:00:00Z',
        'America/New_York'
      ]
    ] as const) {
      const period = periodFor(definition, new Date(now), timezone);
      const back = periodsFromRow(definition, {
        periodStart: period.start,
        periodEnd: period.end,
        timezone
      });
      assert.deepEqual(back, {
        current: period.current,
        previous: period.previous
      });
    }
  });

  it("refuses a row whose period doesn't fit its template", () => {
    assert.throws(() =>
      periodsFromRow(monthly, {
        periodStart: new Date('2026-09-02T00:00:00Z'),
        periodEnd: new Date('2026-10-01T00:00:00Z'),
        timezone: 'UTC'
      })
    );
  });
});

describe('readiness', () => {
  const periods = {
    current: { start: '2026-09-08', end: '2026-09-10' },
    previous: { start: '2026-09-05', end: '2026-09-07' }
  };
  const day = (date: string, rolled = true, final = true) => ({
    date,
    rolled,
    final
  });

  const all = (final = (_: string) => true) =>
    ['05', '06', '07', '08', '09', '10'].map((d) =>
      day(`2026-09-${d}`, true, final(d))
    );

  it('is ready and final when every day is rolled up and final', () => {
    assert.deepEqual(readiness(periods, all(), '2026-01-01'), {
      missing: [],
      hasPrevious: true,
      final: true
    });
  });

  it('waits for days of the period not rolled up yet', () => {
    const days = all().filter((d) => d.date !== '2026-09-09');
    days.push(day('2026-09-09', false));
    assert.deepEqual(readiness(periods, days, '2026-01-01').missing, [
      '2026-09-09'
    ]);
  });

  it('skips days before the project, and then has no previous period', () => {
    const days = [day('2026-09-09'), day('2026-09-10')];
    assert.deepEqual(readiness(periods, days, '2026-09-09'), {
      missing: [],
      hasPrevious: false,
      final: true
    });
  });

  it("goes without a previous period that's partly missing", () => {
    // e.g. days past trace retention that were never rolled up.
    const days = all().filter((d) => d.date !== '2026-09-05');
    assert.deepEqual(readiness(periods, days, '2026-01-01'), {
      missing: [],
      hasPrevious: false,
      final: true
    });
  });

  it('is not final while a day it uses has a late write pending', () => {
    assert.equal(
      readiness(
        periods,
        all((d) => d !== '09'),
        '2026-01-01'
      ).final,
      false
    );
    assert.equal(
      readiness(
        periods,
        all((d) => d !== '06'),
        '2026-01-01'
      ).final,
      false
    );
    // A pending late write in a previous period that isn't used is moot.
    const days = all((d) => d !== '06').filter((d) => d.date !== '2026-09-05');
    assert.equal(readiness(periods, days, '2026-01-01').final, true);
  });
});

describe('expiryFor', () => {
  const at = new Date('2026-10-01T01:00:00Z');
  it('adds the template retention to the generation time', () => {
    assert.equal(
      expiryFor('90d', at)?.toISOString(),
      '2026-12-30T01:00:00.000Z'
    );
    assert.equal(
      expiryFor('6m', at)?.toISOString(),
      '2027-04-01T01:00:00.000Z'
    );
    assert.equal(
      expiryFor('2y', at)?.toISOString(),
      '2028-10-01T01:00:00.000Z'
    );
    assert.equal(
      expiryFor('7y', at)?.toISOString(),
      '2033-10-01T01:00:00.000Z'
    );
    assert.equal(expiryFor('forever', at), null);
  });

  it('lands on the last day of a shorter month', () => {
    assert.equal(
      expiryFor('6m', new Date('2026-08-31T09:30:00Z'))?.toISOString(),
      '2027-02-28T09:30:00.000Z'
    );
    assert.equal(
      expiryFor('1y', new Date('2028-02-29T00:00:00Z'))?.toISOString(),
      '2029-02-28T00:00:00.000Z'
    );
  });
});

describe('describeScope', () => {
  const none = { workflow: {}, reason: {} };

  it('says what the report covers in plain words', () => {
    assert.equal(
      describeScope([], null, none, 'Acme Ops'),
      'All workflows in all environments'
    );
    assert.equal(
      describeScope([], { name: 'Acme' }, none, 'Acme Ops'),
      'All workflows, as shown in the Acme portal'
    );
    assert.equal(
      describeScope(
        [
          { field: 'name', op: 'is', value: 'Evaluation' },
          { field: 'environment', op: 'is', value: 'Production' }
        ],
        { name: 'Zelora' },
        none,
        'Acme Ops'
      ),
      'The Evaluation workflow in the Production environment, as shown in the Zelora portal'
    );
    assert.equal(
      describeScope(
        [
          { field: 'environment', op: 'is', value: 'production' },
          { field: 'name', op: 'contains', value: 'invoice' }
        ],
        null,
        none,
        'Acme Ops'
      ),
      'Workflows with "invoice" in their name in the production environment'
    );
  });

  it('names workflows by their labels and says who set them', () => {
    assert.equal(
      describeScope(
        [{ field: 'name', op: 'is', value: 'invoice-v2' }],
        null,
        { workflow: { 'invoice-v2': 'Invoice processing' }, reason: {} },
        'Acme Ops'
      ),
      'The Invoice processing workflow in all environments. Names shown are labels set by Acme Ops.'
    );
  });
});

describe('snapshot hashing', () => {
  it('hashes the same data the same, whatever the key order', () => {
    const a = canonicalJson({ b: 1, a: { d: [2, { z: 1, y: 2 }], c: null } });
    const b = canonicalJson({ a: { c: null, d: [2, { y: 2, z: 1 }] }, b: 1 });
    assert.equal(a, '{"a":{"c":null,"d":[2,{"y":2,"z":1}]},"b":1}');
    assert.equal(sha256(a), sha256(b));
  });
});

describe('storage and addresses', () => {
  it('keeps reports under the reports/ prefix', () => {
    // Named by hash, so an attempt never overwrites a PDF already issued.
    assert.deepEqual(reportKeys('p1', 'r1', { snapshot: 'aa', pdf: 'bb' }), {
      snapshot: 'reports/p1/r1/snapshot-aa.json',
      pdf: 'reports/p1/r1/report-bb.pdf'
    });
  });

  it('prints the verify page without a scheme', () => {
    assert.equal(
      verifyAddress('https://app.recount.example.org/'),
      'app.recount.example.org/-/verify'
    );
  });
});
