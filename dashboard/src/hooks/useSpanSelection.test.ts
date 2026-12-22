import { describe, it, expect } from 'vitest';

import { deriveSpanState } from './useSpanSelection';
import type { Span } from '@/types/trace';

function makeSpan(overrides: object = {}): Span {
  return {
    id: 'span-1',
    type: 'json',
    name: 'Test Span',
    description: null,
    input: null,
    output: null,
    alerts: [],
    durationMs: null,
    order: 0,
    parentOrder: null,
    metadata: null,
    visibility: 'internal',
    ...overrides
  } as Span;
}

const outer = makeSpan({ id: 'outer', type: 'group', order: 0 });
const inner = makeSpan({
  id: 'inner',
  type: 'group',
  order: 1,
  parentOrder: 0
});
const leaf = makeSpan({ id: 'leaf', order: 2, parentOrder: 1 });
const top = makeSpan({ id: 'top', order: 3 });
const spans = [outer, inner, leaf, top];

describe('deriveSpanState', () => {
  it('finds the group directly holding a nested span', () => {
    expect(deriveSpanState('leaf', spans)).toEqual({
      selectedSpan: leaf,
      parentGroupOfSelected: inner
    });
  });

  it('has no parent group for a top-level span', () => {
    expect(deriveSpanState('top', spans).parentGroupOfSelected).toBeNull();
  });

  it('shows a selected group as itself, not its parent', () => {
    expect(deriveSpanState('inner', spans).parentGroupOfSelected).toBeNull();
  });

  it('selects nothing without an id', () => {
    expect(deriveSpanState(null, spans)).toEqual({
      selectedSpan: null,
      parentGroupOfSelected: null
    });
  });
});
