import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { SpanDetailPanel } from './SpanDetailPanel';
import type { Span } from '@/types/trace';

function makeSpan(overrides: object = {}): Span {
  return {
    id: 'span-1',
    type: 'json',
    name: 'Policy Lookup',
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

const baseProps = {
  selectedId: null,
  selectedSpan: null,
  parentGroupOfSelected: null,
  selectedId2: null,
  selectedSpan2: null,
  parentGroupOfSelected2: null,
  childrenMap: new Map<number, Span[]>(),
  isLastSpan: () => false,
  onClearCompare: vi.fn(),
  showLinkCopy: false,
  showPortalUserBadge: false
};

describe('SpanDetailPanel — single mode', () => {
  it('shows empty state when no span is selected', () => {
    render(<SpanDetailPanel {...baseProps} splitMode={false} />);
    expect(
      screen.getByText('Select a span to view details')
    ).toBeInTheDocument();
  });

  it('renders selected span name', () => {
    const span = makeSpan({ id: 'span-1', name: 'Policy Lookup' });
    render(
      <SpanDetailPanel
        {...baseProps}
        splitMode={false}
        selectedId="span-1"
        selectedSpan={span}
      />
    );
    expect(screen.getByText('Policy Lookup')).toBeInTheDocument();
  });

  it('does not show comparison empty state in single mode', () => {
    render(<SpanDetailPanel {...baseProps} splitMode={false} />);
    expect(
      screen.queryByText('Select a span to compare')
    ).not.toBeInTheDocument();
  });
});

describe('SpanDetailPanel — split mode', () => {
  it('shows both panes', () => {
    render(<SpanDetailPanel {...baseProps} splitMode={true} />);
    expect(
      screen.getByText('Select a span to view details')
    ).toBeInTheDocument();
    expect(screen.getByText('Select a span to compare')).toBeInTheDocument();
  });

  it('renders span name in top pane', () => {
    const span = makeSpan({ id: 'span-1', name: 'Policy Lookup' });
    render(
      <SpanDetailPanel
        {...baseProps}
        splitMode={true}
        selectedId="span-1"
        selectedSpan={span}
      />
    );
    expect(screen.getByText('Policy Lookup')).toBeInTheDocument();
    expect(screen.getByText('Select a span to compare')).toBeInTheDocument();
  });

  it('renders span name in bottom pane', () => {
    const span1 = makeSpan({ id: 'span-1', name: 'Policy Lookup' });
    const span2 = makeSpan({ id: 'span-2', name: 'Fraud Check' });
    render(
      <SpanDetailPanel
        {...baseProps}
        splitMode={true}
        selectedId="span-1"
        selectedSpan={span1}
        selectedId2="span-2"
        selectedSpan2={span2}
      />
    );
    expect(screen.getByText('Policy Lookup')).toBeInTheDocument();
    expect(screen.getByText('Fraud Check')).toBeInTheDocument();
  });

  it('shows close button in bottom pane', () => {
    render(<SpanDetailPanel {...baseProps} splitMode={true} />);
    expect(screen.getByTitle('Close comparison')).toBeInTheDocument();
  });

  it('calls onClearCompare when close button clicked', async () => {
    const user = userEvent.setup();
    const onClearCompare = vi.fn();
    render(
      <SpanDetailPanel
        {...baseProps}
        splitMode={true}
        onClearCompare={onClearCompare}
      />
    );
    await user.click(screen.getByTitle('Close comparison'));
    expect(onClearCompare).toHaveBeenCalledOnce();
  });
});
