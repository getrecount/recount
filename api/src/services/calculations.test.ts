import { describe, expect, test, vi } from 'vitest';

const evaluateCalculation = vi.hoisted(() => vi.fn());
vi.mock('calc', async (importOriginal) => ({
  ...(await importOriginal<typeof import('calc')>()),
  evaluateCalculation
}));
vi.mock('./logger', () => ({ default: { error: vi.fn() } }));

const { evaluateTableSpan, withDrawnCalculations } =
  await import('./calculations');

describe('evaluateTableSpan', () => {
  test('keeps the trace when the evaluator itself fails', () => {
    evaluateCalculation.mockImplementation(() => {
      throw new Error('bug');
    });
    const { output, alerts } = evaluateTableSpan(undefined, {
      calculations: [
        {
          key: 'estimate',
          lines: [
            { key: 'supply', quantity: 1, rate: 2, value: 2 },
            { key: 'fee', value: 5 }
          ]
        }
      ]
    });
    const [result] = (
      output as {
        results: { lines: unknown[]; problems: string[]; primary: string }[];
      }
    ).results;
    // The stated values survive, so the lines still show what was sent.
    expect(result.lines).toEqual([
      { key: 'supply', status: 'error', value: '2', reason: 'internal' },
      { key: 'fee', status: 'stated', value: '5' }
    ]);
    expect(result.primary).toBe('fee');
    expect(result.problems).toEqual([expect.stringMatching(/internal error/)]);
    expect(alerts).toEqual([]);
  });
});

describe('withDrawnCalculations', () => {
  test('adds the rows a person sees, drawn from the stored results', async () => {
    const real = await vi.importActual<typeof import('calc')>('calc');
    evaluateCalculation.mockImplementation(real.evaluateCalculation);
    const calc = {
      key: 'estimate',
      title: 'Estimate',
      currency: 'AUD',
      inputs: [{ key: 'days', value: 365.25, unit: 'days' }],
      lines: [
        {
          key: 'supply',
          label: 'Supply',
          quantity: 'days',
          rate: 0.670883,
          value: 245.04
        }
      ]
    };
    const { output } = evaluateTableSpan(undefined, { calculations: [calc] });
    const span = withDrawnCalculations({ type: 'table', output });
    expect((span.output as unknown as { drawn: unknown[] }).drawn).toEqual([
      {
        key: 'estimate',
        title: 'Estimate',
        columns: ['Charge', 'Quantity', 'Rate', 'Amount'],
        rows: [['Supply', '365.25 days', '$0.670883/day', '$245.04']]
      }
    ]);
  });

  test('never evaluates: a side stored without results draws its stated values', () => {
    evaluateCalculation.mockImplementation(() => {
      throw new Error('readers must not evaluate');
    });
    const span = withDrawnCalculations({
      type: 'table',
      output: {
        calculations: [
          {
            key: 'estimate',
            currency: 'AUD',
            lines: [{ key: 'fee', label: 'Fee', value: 5 }]
          }
        ]
      }
    });
    expect(
      (span.output as unknown as { drawn: { rows: unknown[] }[] }).drawn[0].rows
    ).toEqual([['Fee', '', '', '$5.00']]);
  });

  test('leaves other spans alone', () => {
    const span = { type: 'json', output: { calculations: [] } };
    expect(withDrawnCalculations(span)).toBe(span);
  });
});
