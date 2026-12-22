import { describe, it, expect } from 'vitest';

import { formatRate } from './traceGroupStats';

describe('formatRate', () => {
  it('rounds to a whole percent', () => {
    expect(formatRate(4, 10)).toBe('40%');
    expect(formatRate(1, 3)).toBe('33%');
  });

  it('keeps a decimal under 1%, so a rare error still shows', () => {
    expect(formatRate(5, 1000)).toBe('0.5%');
    expect(formatRate(1, 5000)).toBe('<0.1%');
  });

  it("never rounds up to 100% while some runs didn't", () => {
    expect(formatRate(999, 1000)).toBe('99%');
    expect(formatRate(10, 10)).toBe('100%');
  });

  it('is 0% with nothing to count, or nothing counted', () => {
    expect(formatRate(0, 10)).toBe('0%');
    expect(formatRate(0, 0)).toBe('0%');
  });
});
