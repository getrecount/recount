import { describe, expect, it } from 'vitest';

import type { Span } from '@/types/trace';
import { diffJson, diffTraces, numericDelta, type SpanPair } from './traceDiff';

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

function trace(spans: Span[], metadata: Record<string, unknown> | null = null) {
  return { spans, metadata };
}

// Compact view of an alignment for readable assertions.
function shape(pairs: SpanPair[]): string[] {
  return pairs.map((p) => {
    const name = p.kind === 'onlyB' ? p.b.name : p.a.name;
    return `${p.kind}:${name}`;
  });
}

describe('diffJson', () => {
  it('reports nested changes by path', () => {
    const { changes } = diffJson(
      'output',
      { discount: { pct: 12 }, lines: [{ amount: 5 }, { amount: 7 }] },
      { discount: { pct: 15 }, lines: [{ amount: 5 }, { amount: 9 }] }
    );
    expect(changes).toEqual([
      { field: 'output', path: 'discount.pct', kind: 'changed', a: 12, b: 15 },
      { field: 'output', path: 'lines[1].amount', kind: 'changed', a: 7, b: 9 }
    ]);
  });

  it('keeps absent and null distinct', () => {
    const { changes } = diffJson('input', { cap: null }, {});
    expect(changes).toEqual([
      { field: 'input', path: 'cap', kind: 'removed', a: null }
    ]);
  });

  it('reports added and removed array items', () => {
    const { changes } = diffJson('output', [1, 2], [1, 2, 3]);
    expect(changes).toEqual([
      { field: 'output', path: '[2]', kind: 'added', b: 3 }
    ]);
  });

  it('treats a null field and a missing field as the same', () => {
    expect(diffJson('metadata', null, undefined).changes).toEqual([]);
  });

  it('ignores values that are UUIDs or ISO timestamps on both sides', () => {
    const { changes } = diffJson(
      'input',
      {
        requestId: '3f2b8c1e-8a4d-4c55-9b1a-1f7e2d3c4b5a',
        at: '2026-03-03T10:00:00.000Z'
      },
      {
        requestId: 'a9c7e6d5-1b2c-4d3e-8f9a-0b1c2d3e4f5a',
        at: '2026-04-03T10:00:00+10:00'
      }
    );
    expect(changes).toEqual([]);
  });

  it('still reports a volatile-looking value replacing a normal one', () => {
    const { changes } = diffJson(
      'input',
      { at: 'pending' },
      { at: '2026-04-03T10:00:00Z' }
    );
    expect(changes).toHaveLength(1);
  });

  it('never reports two redacted values as different', () => {
    const { changes } = diffJson(
      'input',
      { email: { __redacted: true } },
      { email: { __redacted: true } }
    );
    expect(changes).toEqual([]);
  });

  it('reports a value becoming redacted without walking the placeholder', () => {
    const { changes } = diffJson(
      'input',
      { email: 'a@b.co' },
      { email: { __redacted: true } }
    );
    expect(changes).toEqual([
      {
        field: 'input',
        path: 'email',
        kind: 'changed',
        a: 'a@b.co',
        b: { __redacted: true }
      }
    ]);
  });

  it('caps the number of changes and flags truncation', () => {
    const a = Object.fromEntries(
      Array.from({ length: 500 }, (_, i) => [`k${i}`, i])
    );
    const b = Object.fromEntries(
      Array.from({ length: 500 }, (_, i) => [`k${i}`, i + 1])
    );
    const result = diffJson('output', a, b);
    expect(result.changes).toHaveLength(200);
    expect(result.truncated).toBe(true);
  });

  it('keeps comparing other keys after a too-deep difference', () => {
    const nest = (leaf: number) => {
      let v: unknown = leaf;
      for (let i = 0; i < 30; i++) {
        v = { x: v };
      }
      return v;
    };
    const result = diffJson(
      'output',
      { deep: nest(1), later: 1 },
      { deep: nest(2), later: 2 }
    );
    expect(result.truncated).toBe(true);
    expect(result.changes.map((c) => c.path)).toContain('later');
  });

  it('stops descending past the depth limit but still reports a difference', () => {
    const nest = (leaf: number) => {
      let v: unknown = leaf;
      for (let i = 0; i < 30; i++) {
        v = { x: v };
      }
      return v;
    };
    const result = diffJson('output', nest(1), nest(2));
    expect(result.changes).toHaveLength(1);
    expect(result.truncated).toBe(true);
  });
});

describe('numericDelta', () => {
  it('gives the absolute and percentage change', () => {
    expect(
      numericDelta({
        field: 'output',
        path: 'p',
        kind: 'changed',
        a: 12,
        b: 15
      })
    ).toEqual({ abs: 3, pct: 25 });
  });

  it('has no percentage from zero', () => {
    expect(
      numericDelta({ field: 'output', path: 'p', kind: 'changed', a: 0, b: 5 })
    ).toEqual({ abs: 5, pct: null });
  });

  it('is null for non-numeric changes', () => {
    expect(
      numericDelta({
        field: 'output',
        path: 'p',
        kind: 'changed',
        a: 'x',
        b: 1
      })
    ).toBeNull();
  });
});

describe('diffTraces', () => {
  it('reports identical traces as identical', () => {
    const make = () =>
      trace([
        span(0, 'load_account', { output: { tier: 'gold' } }),
        span(1, 'price', { output: { total: 100 } })
      ]);
    const diff = diffTraces(make(), make());
    expect(diff.firstDivergence).toBeNull();
    expect(diff.counts).toEqual({ same: 2, changed: 0, onlyA: 0, onlyB: 0 });
    expect(diff.root.every((p) => p.identical)).toBe(true);
  });

  it('ignores duration differences', () => {
    const diff = diffTraces(
      trace([span(0, 'price', { durationMs: 5 })]),
      trace([span(0, 'price', { durationMs: 500 })])
    );
    expect(diff.counts.same).toBe(1);
  });

  it('aligns by name so an inserted step does not shift later spans', () => {
    const diff = diffTraces(
      trace([span(0, 'load'), span(1, 'discount'), span(2, 'total')]),
      trace([
        span(0, 'load'),
        span(1, 'discount'),
        span(2, 'loyalty_cap'),
        span(3, 'total')
      ])
    );
    expect(shape(diff.root)).toEqual([
      'same:load',
      'same:discount',
      'onlyB:loyalty_cap',
      'same:total'
    ]);
  });

  it('puts removals before additions within a gap', () => {
    const diff = diffTraces(
      trace([span(0, 'load'), span(1, 'old_rule'), span(2, 'total')]),
      trace([span(0, 'load'), span(1, 'new_rule'), span(2, 'total')])
    );
    expect(shape(diff.root)).toEqual([
      'same:load',
      'onlyA:old_rule',
      'onlyB:new_rule',
      'same:total'
    ]);
  });

  it('matches only spans of the same type', () => {
    const diff = diffTraces(
      trace([span(0, 'fetch', { type: 'http' })]),
      trace([span(0, 'fetch', { type: 'db' })])
    );
    expect(shape(diff.root)).toEqual(['onlyA:fetch', 'onlyB:fetch']);
  });

  it('handles loops that ran a different number of times', () => {
    const items = (n: number) =>
      Array.from({ length: n }, (_, i) =>
        span(i + 1, 'line_item', { parentOrder: 0, output: { i } })
      );
    const diff = diffTraces(
      trace([span(0, 'lines', { type: 'group' }), ...items(3)]),
      trace([span(0, 'lines', { type: 'group' }), ...items(5)])
    );
    expect(shape(diff.root[0].children)).toEqual([
      'same:line_item',
      'same:line_item',
      'same:line_item',
      'onlyB:line_item',
      'onlyB:line_item'
    ]);
    expect(diff.root[0].kind).toBe('same');
    expect(diff.root[0].identical).toBe(false);
  });

  it('finds the first divergence in tree order, inside groups', () => {
    const diff = diffTraces(
      trace([
        span(0, 'pricing', { type: 'group' }),
        span(1, 'base', { parentOrder: 0, output: { v: 10 } }),
        span(2, 'discount', { parentOrder: 0, output: { pct: 12 } }),
        span(3, 'total', { output: { v: 88 } })
      ]),
      trace([
        span(0, 'pricing', { type: 'group' }),
        span(1, 'base', { parentOrder: 0, output: { v: 10 } }),
        span(2, 'discount', { parentOrder: 0, output: { pct: 15 } }),
        span(3, 'total', { output: { v: 85 } })
      ])
    );
    const first = diff.firstDivergence;
    expect(first?.kind).toBe('changed');
    expect(first?.kind === 'changed' && first.a.name).toBe('discount');
    expect(diff.counts).toEqual({ same: 2, changed: 2, onlyA: 0, onlyB: 0 });
  });

  it('marks a missing group and all its children as one-sided', () => {
    const diff = diffTraces(
      trace([
        span(0, 'fraud_checks', { type: 'group' }),
        span(1, 'velocity', { parentOrder: 0 }),
        span(2, 'geo', { parentOrder: 0 })
      ]),
      trace([])
    );
    expect(diff.counts).toEqual({ same: 0, changed: 0, onlyA: 3, onlyB: 0 });
    expect(shape(diff.root[0].children)).toEqual([
      'onlyA:velocity',
      'onlyA:geo'
    ]);
  });

  it('treats a changed alert status as a change', () => {
    const diff = diffTraces(
      trace([
        span(0, 'margin', {
          alerts: [{ level: 'warn', status: 'ok', label: 'Low margin' }]
        })
      ]),
      trace([
        span(0, 'margin', {
          alerts: [{ level: 'warn', status: 'warn', label: 'Low margin' }]
        })
      ])
    );
    const [pair] = diff.root;
    expect(pair.kind).toBe('changed');
    expect(pair.kind === 'changed' && pair.changes[0].path).toBe('[0].status');
  });

  it('diffs trace-level metadata separately from spans', () => {
    const diff = diffTraces(
      trace([], { customer: 'acme', plan: 'standard' }),
      trace([], { customer: 'acme', plan: 'pro' })
    );
    expect(diff.traceMetadataChanges).toEqual([
      {
        field: 'metadata',
        path: 'plan',
        kind: 'changed',
        a: 'standard',
        b: 'pro'
      }
    ]);
  });

  // Exercises the linear fallback past MAX_LCS_CELLS.
  it('stays correct on sibling lists too large for LCS', () => {
    const many = (n: number, extraAt: number | null) => {
      const out: Span[] = [];
      for (let i = 0, order = 0; i < n; i++) {
        if (i === extraAt) {
          out.push(span(order++, 'extra'));
        }
        out.push(span(order++, `step_${i}`));
      }
      return out;
    };
    const diff = diffTraces(trace(many(600, null)), trace(many(600, 300)));
    expect(diff.counts).toEqual({ same: 600, changed: 0, onlyA: 0, onlyB: 1 });
    expect(shape(diff.root)[300]).toBe('onlyB:extra');
  });
});
