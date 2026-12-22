// Shared with the SDKs, so every implementation agrees on what a calculation
// evaluates to.

import { describe, expect, it } from 'vitest';

import { evaluateCalculation } from '../calculate';
import type { Calculation, CheckStatus } from '../types';
import cases from './cases.json';

type Case = {
  name: string;
  calculation: Calculation;
  expect: {
    lines?: Record<
      string,
      {
        status?: CheckStatus;
        formula?: string;
        value?: string | null;
        evaluated?: string | null;
        difference?: string;
      }
    >;
    primary?: string;
    coverage?: Partial<Record<CheckStatus, number>>;
    alerts?: number;
  };
};

describe('conformance', () => {
  for (const c of cases as unknown as Case[]) {
    it(c.name, () => {
      const result = evaluateCalculation(c.calculation);
      expect(result.problems).toEqual([]);
      for (const [key, wanted] of Object.entries(c.expect.lines ?? {})) {
        const line = result.lines.find((l) => l.key === key);
        expect(line, key).toBeDefined();
        expect(line, key).toMatchObject(wanted);
      }
      if (c.expect.primary !== undefined) {
        expect(result.primary).toBe(c.expect.primary);
      }
      for (const [status, count] of Object.entries(c.expect.coverage ?? {})) {
        expect(result.coverage[status as CheckStatus], status).toBe(count);
      }
      if (c.expect.alerts !== undefined) {
        expect(result.alerts).toHaveLength(c.expect.alerts);
      }
    });
  }
});
