import assert from 'node:assert/strict';
import { describe, it } from 'vitest';
import { REDACTED } from 'db';

import { describeCoverage, formatRecordValue } from './layout';
import { qrRuns } from './document';

describe('formatRecordValue', () => {
  const tz = 'Australia/Sydney';
  it('reads values as a client would', () => {
    assert.equal(formatRecordValue('6585', 'money', tz), '$6,585.00');
    assert.equal(formatRecordValue('6585.5', 'money', tz), '$6,585.50');
    assert.equal(formatRecordValue('-12.00', 'money', tz), '−$12.00');
    assert.equal(formatRecordValue('1234567.25', 'number', tz), '1,234,567.25');
    assert.equal(formatRecordValue('-0.10', 'percent', tz), '−10.0%');
    assert.equal(formatRecordValue('0.025', 'percent', tz), '2.5%');
    assert.equal(formatRecordValue('2026-03-14', 'date', tz), '14 Mar 2026');
    assert.equal(
      formatRecordValue('2026-03-13T22:30:00.000Z', 'datetime', tz),
      '14 Mar 2026, 09:30'
    );
    assert.equal(formatRecordValue(true, 'boolean', tz), 'Yes');
    assert.equal(formatRecordValue(REDACTED, 'money', tz), 'Redacted');
    assert.equal(formatRecordValue(null, 'text', tz), '—');
    assert.equal(formatRecordValue('0800', 'text', tz), '0800');
  });

  it('describes coverage', () => {
    assert.equal(describeCoverage(4212, 4212), '4,212 of 4,212');
    assert.equal(describeCoverage(0, 4212), 'None of 4,212');
    assert.equal(describeCoverage(0, 0), 'No records');
  });
});

describe('qrRuns', () => {
  it('encodes the verify address as runs of dark modules', () => {
    const qr = qrRuns('https://app.example.com/-/verify');
    assert.ok(qr.size >= 21);
    assert.ok(qr.runs.length > 0);
    for (const run of qr.runs) {
      assert.ok(run.column + run.length <= qr.size);
      assert.ok(run.row < qr.size);
    }
    // The top-left finder pattern starts with a run of 7.
    assert.deepEqual(qr.runs[0], { row: 0, column: 0, length: 7 });
  });
});
