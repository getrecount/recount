import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';

import { SpanTreeList } from './SpanTreeList';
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

function renderList(topLevel: Span[], childrenMap = new Map<number, Span[]>()) {
  render(
    <SpanTreeList
      topLevel={topLevel}
      childrenMap={childrenMap}
      selectedId={null}
      onSelect={vi.fn()}
    />
  );
}

const end = makeSpan({ id: 'end', name: 'End', order: 99 });

describe('SpanTreeList hot path', () => {
  it('emphasises the slowest span and the groups it sits in', () => {
    const group = makeSpan({
      id: 'g1',
      type: 'group',
      name: 'Group',
      order: 1
    });
    const slow = makeSpan({
      id: 'slow',
      order: 2,
      parentOrder: 1,
      durationMs: 90
    });
    renderList(
      [makeSpan({ id: 'fast', order: 0, durationMs: 10 }), group, end],
      new Map([[1, [slow]]])
    );
    // Collapsed, the group carries the emphasis down to its slow child.
    expect(screen.getByText('10ms')).toHaveClass('text-text-muted');
    expect(screen.getByText('90ms')).toHaveClass('text-text-primary');
  });

  it('passes over the last span, which shows no duration', () => {
    renderList([
      makeSpan({ id: 'a', order: 0, durationMs: 10 }),
      makeSpan({ id: 'b', order: 1, durationMs: 20 }),
      makeSpan({ id: 'last', name: 'Last', order: 2, durationMs: 500 })
    ]);
    expect(screen.getByText('20ms')).toHaveClass('text-text-primary');
    expect(screen.getByText('10ms')).toHaveClass('text-text-muted');
  });

  it('emphasises nothing with a single timed span', () => {
    renderList([makeSpan({ id: 'a', order: 0, durationMs: 10 }), end]);
    expect(screen.getByText('10ms')).toHaveClass('text-text-muted');
  });
});

describe('SpanTreeList time shares', () => {
  it("draws each timed span's share of the run, groups from their children", () => {
    const group = makeSpan({
      id: 'g1',
      type: 'group',
      name: 'Group',
      order: 1
    });
    const slow = makeSpan({
      id: 'slow',
      order: 2,
      parentOrder: 1,
      durationMs: 90
    });
    renderList(
      [makeSpan({ id: 'fast', order: 0, durationMs: 10 }), group, end],
      new Map([[1, [slow]]])
    );

    const widths = screen
      .getAllByTestId('duration-share')
      .map((bar) => bar.style.width);
    expect(widths).toEqual(['10%', '90%']);
  });

  it('draws no bars when nothing is timed', () => {
    renderList([makeSpan({ id: 'a' }), end]);

    expect(screen.queryAllByTestId('duration-share')).toHaveLength(0);
  });
});

describe('SpanTreeList alerts', () => {
  it('marks a span with an alert', () => {
    renderList([
      makeSpan({
        id: 'a',
        name: 'Credit policy',
        alerts: [{ level: 'warn', status: 'warn', label: 'Referred' }]
      }),
      end
    ]);

    expect(
      screen
        .getByText('Credit policy')
        .closest('button')!
        .querySelector('.text-warning')
    ).not.toBeNull();
  });

  it('marks a warning message', () => {
    renderList([
      makeSpan({ id: 'a', durationMs: 5 }),
      makeSpan({
        id: 'm',
        type: 'message',
        name: 'Decision',
        order: 1,
        output: { level: 'warn', text: 'Referred' }
      }),
      end
    ]);

    const name = screen.getByText('Decision');
    expect(name.closest('button')!.querySelector('.bg-warning')).not.toBeNull();
  });
});
