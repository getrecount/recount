import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import {
  MessageSpanListItem,
  SpanListItem,
  SpanGroupItem,
  SpanTreeRow
} from './SpanList';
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

function makeGroup(id = 'g1', name = 'My Group'): Span {
  return {
    id,
    type: 'group',
    name,
    description: null,
    input: null,
    output: null,
    durationMs: null,
    order: 0,
    metadata: null
  } as Span;
}

describe('SpanListItem', () => {
  it('renders span name', () => {
    render(
      <SpanListItem
        span={makeSpan({ name: 'Fetch user' })}
        selectedId={null}
        onSelect={vi.fn()}
      />
    );
    expect(screen.getByText('Fetch user')).toBeInTheDocument();
  });

  it('calls onSelect with span id when clicked', async () => {
    const user = userEvent.setup();
    const onSelect = vi.fn();
    render(
      <SpanListItem
        span={makeSpan({ id: 'abc' })}
        selectedId={null}
        onSelect={onSelect}
      />
    );
    await user.click(screen.getByRole('button'));
    expect(onSelect).toHaveBeenCalledWith('abc');
  });

  it('does not render compare button without onSelectCompare', () => {
    render(
      <SpanListItem span={makeSpan()} selectedId={null} onSelect={vi.fn()} />
    );
    expect(
      screen.queryByTitle('Compare in split view')
    ).not.toBeInTheDocument();
  });

  it('renders compare button when onSelectCompare is provided', () => {
    render(
      <SpanListItem
        span={makeSpan()}
        selectedId={null}
        onSelect={vi.fn()}
        onSelectCompare={vi.fn()}
      />
    );
    expect(screen.getByTitle('Compare in split view')).toBeInTheDocument();
  });

  it('calls onSelectCompare with span id when compare button clicked', async () => {
    const user = userEvent.setup();
    const onSelectCompare = vi.fn();
    render(
      <SpanListItem
        span={makeSpan({ id: 'abc' })}
        selectedId={null}
        onSelect={vi.fn()}
        onSelectCompare={onSelectCompare}
      />
    );
    await user.click(screen.getByTitle('Compare in split view'));
    expect(onSelectCompare).toHaveBeenCalledWith('abc');
  });

  it('does not call onSelect when compare button is clicked', async () => {
    const user = userEvent.setup();
    const onSelect = vi.fn();
    render(
      <SpanListItem
        span={makeSpan()}
        selectedId={null}
        onSelect={onSelect}
        onSelectCompare={vi.fn()}
      />
    );
    await user.click(screen.getByTitle('Compare in split view'));
    expect(onSelect).not.toHaveBeenCalled();
  });
});

describe('SpanListItem duration', () => {
  it('renders the duration', () => {
    render(
      <SpanListItem
        span={makeSpan({ durationMs: 250 })}
        selectedId={null}
        onSelect={vi.fn()}
      />
    );
    expect(screen.getByText('250ms')).toBeInTheDocument();
  });

  it('hides duration on the last span', () => {
    render(
      <SpanListItem
        span={makeSpan({ durationMs: 250 })}
        selectedId={null}
        onSelect={vi.fn()}
        isLast
      />
    );
    expect(screen.queryByText('250ms')).not.toBeInTheDocument();
  });
});

describe('MessageSpanListItem', () => {
  it('toggles expanded text on click', async () => {
    const user = userEvent.setup();
    render(
      <MessageSpanListItem
        span={
          makeSpan({
            type: 'message',
            name: 'DB plans',
            output: { level: 'info', text: '3 plans found' }
          }) as Span & { type: 'message' }
        }
      />
    );
    const button = screen.getByRole('button', { name: /DB plans/ });
    expect(button).toHaveAttribute('aria-expanded', 'false');
    expect(screen.getByText(/3 plans found/)).toBeInTheDocument();
    await user.click(button);
    expect(button).toHaveAttribute('aria-expanded', 'true');
  });
});

describe('SpanGroupItem', () => {
  it('shows child count and worst child status when collapsed', () => {
    render(
      <SpanGroupItem
        span={makeGroup()}
        children={[
          makeSpan({ id: 'c1' }),
          makeSpan({
            id: 'c2',
            type: 'message',
            output: { level: 'warn', text: 'careful' }
          })
        ]}
        selectedId={null}
        onSelect={vi.fn()}
      />
    );
    expect(screen.getByText('2')).toBeInTheDocument();
    expect(screen.getByLabelText('Contains warn')).toBeInTheDocument();
  });

  it('derives duration from children when the group has none', () => {
    render(
      <SpanGroupItem
        span={makeGroup()}
        children={[
          makeSpan({ id: 'c1', durationMs: 100 }),
          makeSpan({ id: 'c2', durationMs: 50 })
        ]}
        selectedId={null}
        onSelect={vi.fn()}
      />
    );
    expect(screen.getByText('150ms')).toBeInTheDocument();
  });

  it('does not render compare button without onSelectCompare', () => {
    render(
      <SpanGroupItem
        span={makeGroup()}
        children={[]}
        selectedId={null}
        onSelect={vi.fn()}
      />
    );
    expect(
      screen.queryByTitle('Compare in split view')
    ).not.toBeInTheDocument();
  });

  it('renders compare button when onSelectCompare is provided', () => {
    render(
      <SpanGroupItem
        span={makeGroup()}
        children={[]}
        selectedId={null}
        onSelect={vi.fn()}
        onSelectCompare={vi.fn()}
      />
    );
    expect(screen.getByTitle('Compare in split view')).toBeInTheDocument();
  });

  it('calls onSelectCompare with group id when compare button clicked', async () => {
    const user = userEvent.setup();
    const onSelectCompare = vi.fn();
    render(
      <SpanGroupItem
        span={makeGroup('g1')}
        children={[]}
        selectedId={null}
        onSelect={vi.fn()}
        onSelectCompare={onSelectCompare}
      />
    );
    await user.click(screen.getByTitle('Compare in split view'));
    expect(onSelectCompare).toHaveBeenCalledWith('g1');
  });

  it('does not call onSelect when compare button clicked', async () => {
    const user = userEvent.setup();
    const onSelect = vi.fn();
    render(
      <SpanGroupItem
        span={makeGroup()}
        children={[]}
        selectedId={null}
        onSelect={onSelect}
        onSelectCompare={vi.fn()}
      />
    );
    await user.click(screen.getByTitle('Compare in split view'));
    expect(onSelect).not.toHaveBeenCalled();
  });

  it('does not expand group when compare button clicked', async () => {
    const user = userEvent.setup();
    const child = makeSpan({ id: 'c1', name: 'Child Span' });
    render(
      <SpanGroupItem
        span={makeGroup()}
        children={[child]}
        selectedId={null}
        onSelect={vi.fn()}
        onSelectCompare={vi.fn()}
      />
    );
    await user.click(screen.getByTitle('Compare in split view'));
    expect(screen.queryByText('Child Span')).not.toBeInTheDocument();
  });

  it('does not pass onSelectCompare to expanded child spans', async () => {
    const user = userEvent.setup();
    const onSelectCompare = vi.fn();
    const child = makeSpan({ id: 'c1', name: 'Child Span' });
    render(
      <SpanGroupItem
        span={makeGroup('g1', 'My Group')}
        children={[child]}
        selectedId={null}
        onSelect={vi.fn()}
        onSelectCompare={onSelectCompare}
      />
    );
    await user.click(screen.getByRole('button', { name: /My Group/ }));
    expect(screen.getAllByTitle('Compare in split view')).toHaveLength(1);
  });
});

describe('SpanTreeRow', () => {
  it('expands nested groups to show their children', async () => {
    const user = userEvent.setup();
    const outer = makeSpan({
      id: 'g1',
      type: 'group',
      name: 'Fulfilment',
      order: 0
    });
    const inner = makeSpan({
      id: 'g2',
      type: 'group',
      name: 'Book shipment',
      order: 1,
      parentOrder: 0
    });
    const leaf = makeSpan({
      id: 'c1',
      name: 'Create consignment',
      order: 2,
      parentOrder: 1,
      durationMs: 400
    });
    render(
      <SpanTreeRow
        span={outer}
        childrenMap={
          new Map([
            [0, [inner]],
            [1, [leaf]]
          ])
        }
        selectedId={null}
        onSelect={vi.fn()}
      />
    );
    await user.click(screen.getByRole('button', { name: /Fulfilment/ }));
    // The inner group's duration comes from its own children.
    expect(screen.getAllByText('400ms')).toHaveLength(2);
    await user.click(screen.getByRole('button', { name: /Book shipment/ }));
    expect(screen.getByText('Create consignment')).toBeInTheDocument();
  });
});

describe('SpanTreeRow nesting', () => {
  const outer = makeSpan({ id: 'g1', type: 'group', name: 'Outer', order: 0 });
  const inner = makeSpan({
    id: 'g2',
    type: 'group',
    name: 'Inner',
    order: 1,
    parentOrder: 0
  });
  const leaf = makeSpan({
    id: 'c1',
    type: 'http',
    name: 'Book courier',
    order: 2,
    parentOrder: 1,
    input: { method: 'POST', url: 'https://courier.test' },
    alerts: [{ status: 'error' }]
  });
  const childrenMap = new Map([
    [0, [inner]],
    [1, [leaf]]
  ]);

  it('surfaces a grandchild alert on the collapsed group', () => {
    render(
      <SpanTreeRow
        span={outer}
        childrenMap={childrenMap}
        selectedId={null}
        onSelect={vi.fn()}
      />
    );
    expect(screen.getByLabelText('Contains error')).toBeInTheDocument();
  });

  it('opens every group above a selected grandchild', () => {
    render(
      <SpanTreeRow
        span={outer}
        childrenMap={childrenMap}
        selectedId="c1"
        onSelect={vi.fn()}
      />
    );
    expect(screen.getByText('Book courier')).toBeInTheDocument();
  });

  it('shows the method on top-level rows only', () => {
    const { unmount } = render(
      <SpanTreeRow span={leaf} selectedId={null} onSelect={vi.fn()} />
    );
    expect(screen.getByText('POST')).toBeInTheDocument();
    unmount();
    render(
      <SpanTreeRow
        span={outer}
        childrenMap={childrenMap}
        selectedId="c1"
        onSelect={vi.fn()}
      />
    );
    expect(screen.getByText('Book courier')).toBeInTheDocument();
    expect(screen.queryByText('POST')).not.toBeInTheDocument();
  });
});
