import assert from 'node:assert/strict';
import { describe, it } from 'vitest';

import {
  describeChange,
  formatDuration,
  formatRate,
  formatValue,
  listNames
} from './format';

describe('format', () => {
  it('formats durations without rounding up into the next unit', () => {
    assert.equal(formatDuration(850), '850ms');
    assert.equal(formatDuration(999.7), '1.0s');
    assert.equal(formatDuration(42_600), '42.6s');
    assert.equal(formatDuration(59_990), '1m');
    assert.equal(formatDuration(119_600), '2m');
    assert.equal(formatDuration(125_000), '2m 5s');
  });

  it('keeps tiny rates from reading as zero', () => {
    assert.equal(formatRate(0.021), '2.1%');
    assert.equal(formatRate(0.0004), '0.04%');
    assert.equal(formatRate(0), '0.0%');
  });

  it('formats each kind of value for a reader', () => {
    assert.equal(formatValue('count', 18420), '18,420');
    assert.equal(formatValue('error_rate', 0.021), '2.1%');
    assert.equal(formatValue('p95_duration', 42_600), '42.6s');
    assert.equal(formatValue('last_seen', '2026-09-03'), '3 September 2026');
    assert.equal(formatValue('count', null), '–');
  });

  it('lists names without ever saying "and 1 more"', () => {
    assert.equal(listNames(['a']), 'a');
    assert.equal(listNames(['a', 'b']), 'a and b');
    assert.equal(listNames(['a', 'b', 'c', 'd']), 'a, b, c and d');
    assert.equal(listNames(['a', 'b', 'c', 'd', 'e']), 'a, b, c and 2 more');
  });

  it('describes changes in plain words', () => {
    assert.equal(describeChange(0.12), 'up 12.0%');
    assert.equal(describeChange(-0.034), 'down 3.4%');
    assert.equal(describeChange(0.0001), 'unchanged');
  });
});
