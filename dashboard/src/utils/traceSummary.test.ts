import { describe, expect, it } from 'vitest';
import { evaluateCalculation, type Calculation } from 'calc';

import type { Span } from '@/types/trace';
import { diffTraces } from './traceDiff';
import {
  diffWords,
  findOutcome,
  highlightTableChanges,
  humanValue,
  stepResult,
  summariseChange,
  type SummaryLine
} from './traceSummary';

let nextId = 0;

function span(
  order: number,
  name: string,
  overrides: Partial<Span> & { parentOrder?: number | null } = {}
): Span {
  return {
    id: `span-${nextId++}`,
    type: 'json',
    name,
    description: null,
    input: null,
    output: null,
    metadata: null,
    alerts: null,
    durationMs: 5,
    order,
    parentOrder: null,
    visibility: 'portal',
    ...overrides
  } as Span;
}

function summarise(a: Partial<Span>, b: Partial<Span>): SummaryLine[] {
  const diff = diffTraces(
    { spans: [span(0, 'step', a)], metadata: null },
    { spans: [span(0, 'step', b)], metadata: null }
  );
  return summariseChange(diff.root[0]).lines;
}

function table(rows: unknown[][], columns = ['Key', 'Value']) {
  return { columns, rows };
}

describe('humanValue', () => {
  it('reads like prose, not JSON', () => {
    expect(humanValue('Approved')).toBe('Approved');
    expect(humanValue(1240.5)).toBe((1240.5).toLocaleString());
    expect(humanValue(null)).toBe('none');
    expect(humanValue(undefined)).toBe('—');
    expect(humanValue({ __redacted: true })).toBe('******');
  });
});

describe('diffWords', () => {
  it('marks only the words that changed', () => {
    expect(
      diffWords('Applied 12% volume discount', 'Applied 15% volume discount')
    ).toEqual([
      { text: 'Applied ', op: 'same' },
      { text: '12%', op: 'removed' },
      { text: '15%', op: 'added' },
      { text: ' volume discount', op: 'same' }
    ]);
  });

  it('handles text appearing from nothing', () => {
    expect(diffWords('', 'Declined')).toEqual([
      { text: 'Declined', op: 'added' }
    ]);
  });
});

describe('summariseChange', () => {
  it('describes an alert that started failing', () => {
    expect(
      summarise(
        { alerts: [{ label: 'Low margin', level: 'warn', status: 'ok' }] },
        { alerts: [{ label: 'Low margin', level: 'warn', status: 'warn' }] }
      )
    ).toEqual([
      {
        kind: 'value',
        label: 'Low margin',
        a: 'passed',
        b: 'warn',
        aTone: 'ok',
        bTone: 'warn'
      }
    ]);
  });

  it('reports a moved alert value even when the verdict held', () => {
    expect(
      summarise(
        {
          alerts: [
            {
              label: 'Low margin',
              level: 'warn',
              status: 'ok',
              checks: [{ target: 'margin', value: 18 }]
            }
          ]
        },
        {
          alerts: [
            {
              label: 'Low margin',
              level: 'warn',
              status: 'ok',
              checks: [{ target: 'margin', value: 11 }]
            }
          ]
        }
      )
    ).toEqual([
      {
        kind: 'value',
        label: 'Low margin · margin',
        a: '18',
        b: '11',
        delta: '-38.9%'
      }
    ]);
  });

  it('notes an alert only one run checked', () => {
    expect(
      summarise(
        { alerts: [] },
        { alerts: [{ label: 'Velocity', level: 'error', status: 'error' }] }
      )
    ).toEqual([{ kind: 'note', text: 'Alert “Velocity” only checked in B' }]);
  });

  it('word-diffs message text and notes a level change', () => {
    const lines = summarise(
      { type: 'message', output: { text: 'Claim approved', level: 'info' } },
      { type: 'message', output: { text: 'Claim declined', level: 'error' } }
    );
    expect(lines[0]).toEqual({
      kind: 'text',
      parts: [
        { text: 'Claim ', op: 'same' },
        { text: 'approved', op: 'removed' },
        { text: 'declined', op: 'added' }
      ]
    });
    expect(lines[1]).toMatchObject({
      kind: 'value',
      label: 'Level',
      a: 'info',
      b: 'error',
      bTone: 'error'
    });
  });

  it('leads with the status for http steps', () => {
    const lines = summarise(
      {
        type: 'http',
        input: { method: 'GET', url: 'https://api.test/rates' },
        output: { status: 200, body: { rate: 1 } }
      },
      {
        type: 'http',
        input: { method: 'GET', url: 'https://api.test/rates' },
        output: { status: 502, body: { error: 'bad gateway' } }
      }
    );
    expect(lines).toEqual([
      {
        kind: 'value',
        label: 'Status',
        a: '200',
        b: '502',
        aTone: 'ok',
        bTone: 'error'
      },
      { kind: 'note', text: 'Response body differs' }
    ]);
  });

  it('diffs an LLM response as text and flags a prompt change', () => {
    const lines = summarise(
      {
        type: 'llm',
        input: { model: 'm1', prompt: 'Assess claim 1' },
        output: { response: 'No fraud indicators.' }
      },
      {
        type: 'llm',
        input: { model: 'm2', prompt: 'Assess claim 2' },
        output: { response: 'Possible fraud indicators.' }
      }
    );
    expect(lines.map((l) => l.kind)).toEqual(['value', 'text', 'note']);
    expect(lines[0]).toMatchObject({ label: 'Model', a: 'm1', b: 'm2' });
    expect(lines[2]).toEqual({ kind: 'note', text: 'Prompt differs' });
  });

  it('counts rows for db steps', () => {
    expect(
      summarise(
        { type: 'db', input: { query: 'q' }, output: { count: 3 } },
        { type: 'db', input: { query: 'q' }, output: { count: 0 } }
      )
    ).toEqual([
      {
        kind: 'value',
        label: 'Rows returned',
        a: '3',
        b: '0',
        delta: '-100%'
      }
    ]);
  });

  it('reads key/value tables row by row, matched on the key', () => {
    const lines = summarise(
      {
        type: 'table',
        output: table([
          ['Base', 1000],
          ['Premium', 1240]
        ])
      },
      {
        type: 'table',
        output: table([
          ['Loading', 50],
          ['Base', 1000],
          ['Premium', 1390]
        ])
      }
    );
    expect(lines).toEqual([
      { kind: 'note', text: '1 row added' },
      {
        kind: 'value',
        label: 'Premium',
        a: (1240).toLocaleString(),
        b: (1390).toLocaleString(),
        delta: '+12.1%'
      }
    ]);
  });

  it('reads a typed cell by its value', () => {
    const typed = (value: number) => ({ __cell: true, value, unit: 'MJ' });
    const lines = summarise(
      { type: 'table', output: table([['Usage', typed(18000)]]) },
      { type: 'table', output: table([['Usage', typed(18481.65)]]) }
    );
    expect(lines).toEqual([
      expect.objectContaining({
        kind: 'value',
        label: 'Usage',
        a: (18000).toLocaleString(),
        b: (18481.65).toLocaleString()
      })
    ]);
  });

  it('compares calculations line by line, as the rows they draw', () => {
    const side = (supply: number) => {
      const calc: Calculation = {
        key: 'estimate',
        currency: 'AUD',
        lines: [
          { key: 'supply', label: 'Supply', value: supply },
          { key: 'fee', label: 'Fee', value: 10 }
        ]
      };
      const { alerts: _alerts, ...result } = evaluateCalculation(calc);
      return { calculations: [calc], results: [result] };
    };
    const lines = summarise(
      { type: 'table', output: side(245.04) },
      { type: 'table', output: side(250) }
    );
    expect(lines).toEqual([
      expect.objectContaining({
        kind: 'value',
        label: 'Supply · Amount',
        a: '$245.04',
        b: '$250.00'
      })
    ]);
  });

  it('names the column for wider tables', () => {
    const cols = ['Check', 'Result', 'Notes'];
    const lines = summarise(
      {
        type: 'table',
        output: table(
          [
            ['Policy active', 'Pass', ''],
            ['Cover active', 'Pass', '']
          ],
          cols
        )
      },
      {
        type: 'table',
        output: table(
          [
            ['Policy active', 'Pass', ''],
            ['Cover active', 'Fail', 'Lapsed']
          ],
          cols
        )
      }
    );
    expect(lines).toEqual([
      { kind: 'value', label: 'Cover active · Result', a: 'Pass', b: 'Fail' },
      {
        kind: 'value',
        label: 'Cover active · Notes',
        a: '(empty)',
        b: 'Lapsed'
      }
    ]);
  });

  it('collapses many changed rows into a count', () => {
    const rows = (v: number) =>
      Array.from({ length: 5 }, (_, i) => [`item ${i}`, v, 'x']);
    const lines = summarise(
      { type: 'table', output: table(rows(1), ['Item', 'Qty', 'Note']) },
      { type: 'table', output: table(rows(2), ['Item', 'Qty', 'Note']) }
    );
    expect(lines).toEqual([{ kind: 'note', text: '5 rows changed' }]);
  });

  it('falls back to plain value lines for json, output first', () => {
    const lines = summarise(
      { input: { tier: 'gold' }, output: { discount: 12 } },
      { input: { tier: 'silver' }, output: { discount: 15 } }
    );
    expect(lines).toEqual([
      {
        kind: 'value',
        label: 'discount',
        a: '12',
        b: '15',
        delta: '+25%'
      },
      { kind: 'value', label: 'input · tier', a: 'gold', b: 'silver' }
    ]);
  });

  it('caps the lines and reports how many were hidden', () => {
    const out = (v: number) =>
      Object.fromEntries(Array.from({ length: 7 }, (_, i) => [`k${i}`, v]));
    const diff = diffTraces(
      { spans: [span(0, 's', { output: out(1) })], metadata: null },
      { spans: [span(0, 's', { output: out(2) })], metadata: null }
    );
    const summary = summariseChange(diff.root[0]);
    expect(summary.lines).toHaveLength(4);
    expect(summary.hidden).toBe(3);
  });

  it('says how many steps inside a group differ', () => {
    const diff = diffTraces(
      {
        spans: [
          span(0, 'checks', { type: 'group' }),
          span(1, 'a', { parentOrder: 0, output: { v: 1 } }),
          span(2, 'b', { parentOrder: 0, output: { v: 1 } })
        ],
        metadata: null
      },
      {
        spans: [
          span(0, 'checks', { type: 'group' }),
          span(1, 'a', { parentOrder: 0, output: { v: 2 } }),
          span(2, 'b', { parentOrder: 0, output: { v: 2 } })
        ],
        metadata: null
      }
    );
    expect(summariseChange(diff.root[0]).lines).toEqual([
      { kind: 'note', text: '2 steps inside differ' }
    ]);
  });
});

describe('highlightTableChanges', () => {
  it('marks changed cells and one-sided rows without touching the rest', () => {
    const [a, b] = highlightTableChanges(
      table([
        ['Base', 1000],
        ['Premium', 1240],
        ['Fee', 10]
      ]),
      table([
        ['Base', 1000],
        ['Premium', 1390],
        ['Loading', 50]
      ])
    ) as [Record<string, unknown>, Record<string, unknown>];

    expect(a.cellHighlights).toEqual([
      [null, null],
      [null, 'warn'],
      [null, null]
    ]);
    expect(a.rowHighlights).toEqual([null, null, 'danger']);
    expect(b.cellHighlights).toEqual([
      [null, null],
      [null, 'warn'],
      [null, null]
    ]);
    expect(b.rowHighlights).toEqual([null, null, 'success']);
  });

  it("keeps the author's own highlights on unchanged cells", () => {
    const withHighlight = {
      ...table([['Policy active', 'Pass']]),
      rowHighlights: ['success' as const]
    };
    const [a] = highlightTableChanges(
      withHighlight,
      withHighlight
    ) as unknown as [Record<string, unknown>];
    expect(a.rowHighlights).toEqual(['success']);
  });

  it('leaves non-tables alone', () => {
    const a = { x: 1 };
    const b = { x: 2 };
    expect(highlightTableChanges(a, b)).toEqual([a, b]);
  });
});

describe('findOutcome', () => {
  it('compares the last step when both runs end on it', () => {
    const diff = diffTraces(
      {
        spans: [
          span(0, 'load'),
          span(1, 'decision', {
            type: 'message',
            output: { text: 'Approved', level: 'info' }
          })
        ],
        metadata: null
      },
      {
        spans: [
          span(0, 'load'),
          span(1, 'decision', {
            type: 'message',
            output: { text: 'Declined', level: 'error' }
          })
        ],
        metadata: null
      }
    );
    const outcome = findOutcome(diff);
    expect(outcome?.kind).toBe('sameStep');
    expect(outcome?.kind === 'sameStep' && outcome.pair.kind).toBe('changed');
  });

  it('descends into a trailing group for its last step', () => {
    const make = (total: number) => ({
      spans: [
        span(0, 'pricing', { type: 'group' }),
        span(1, 'base', { parentOrder: 0 }),
        span(2, 'total', { parentOrder: 0, output: { total } })
      ],
      metadata: null
    });
    const outcome = findOutcome(diffTraces(make(1240), make(1390)));
    expect(outcome?.kind === 'sameStep' && outcome.pair.a.name).toBe('total');
  });

  it('follows each run to its own last step inside a shared group', () => {
    const diff = diffTraces(
      {
        spans: [
          span(0, 'pricing', { type: 'group' }),
          span(1, 'base', { parentOrder: 0 }),
          span(2, 'total', { parentOrder: 0 })
        ],
        metadata: null
      },
      {
        spans: [
          span(0, 'pricing', { type: 'group' }),
          span(1, 'base', { parentOrder: 0 }),
          span(2, 'total', { parentOrder: 0 }),
          span(3, 'surcharge', { parentOrder: 0 })
        ],
        metadata: null
      }
    );
    const outcome = findOutcome(diff);
    expect(outcome?.kind).toBe('differentSteps');
    if (outcome?.kind === 'differentSteps') {
      expect(outcome.a?.name).toBe('total');
      expect(outcome.b?.name).toBe('surcharge');
    }
  });

  it('reports runs that ended on different steps', () => {
    const diff = diffTraces(
      {
        spans: [span(0, 'load'), span(1, 'approve')],
        metadata: null
      },
      {
        spans: [span(0, 'load'), span(1, 'refer_to_underwriter')],
        metadata: null
      }
    );
    const outcome = findOutcome(diff);
    expect(outcome?.kind).toBe('differentSteps');
    if (outcome?.kind === 'differentSteps') {
      expect(outcome.a?.name).toBe('approve');
      expect(outcome.b?.name).toBe('refer_to_underwriter');
    }
  });

  it('is null for two empty runs', () => {
    expect(
      findOutcome(
        diffTraces({ spans: [], metadata: null }, { spans: [], metadata: null })
      )
    ).toBeNull();
  });
});

describe('stepResult', () => {
  it('reads a message as text', () => {
    expect(
      stepResult(
        span(0, 'm', {
          type: 'message',
          output: { text: 'Approved', level: 'info' }
        })
      )
    ).toEqual({ text: 'Approved', facts: [] });
  });

  it('lists the plain fields of an output, leaving nested ones out', () => {
    expect(
      stepResult(
        span(0, 'j', {
          output: { decision: 'block', riskScore: 75, signals: ['a'] }
        })
      )
    ).toEqual({
      text: null,
      facts: [
        { key: 'decision', value: 'block' },
        { key: 'riskScore', value: '75' }
      ]
    });
  });

  it('gives an http step its status', () => {
    expect(
      stepResult(span(0, 'h', { type: 'http', output: { status: 502 } }))
    ).toEqual({ text: null, facts: [{ key: 'status', value: '502' }] });
  });

  it('has nothing to show for a table', () => {
    expect(
      stepResult(
        span(0, 't', {
          type: 'table',
          output: { columns: ['a'], rows: [[1]] }
        })
      )
    ).toEqual({ text: null, facts: [] });
  });
});
