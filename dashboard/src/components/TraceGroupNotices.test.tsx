import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';

import TraceGroupNotices from './TraceGroupNotices';
import type { TraceGroup } from '@/types/traceGroup';

function group(overrides: Partial<TraceGroup>): TraceGroup {
  return {
    name: 'Bill comparison',
    environment: 'production',
    topReason: null,
    p50DurationMs: 236,
    p95DurationMs: 1220,
    lastSeen: '2026-10-09T03:00:00.000Z',
    lastStatus: 'ok',
    total: 18,
    errorCount: 0,
    warnCount: 0,
    trend: { total: 0, errorCount: 0, warnCount: 0 },
    ...overrides
  };
}

describe('TraceGroupNotices', () => {
  it('says nothing about issues that have since cleared', () => {
    const { container } = render(
      <TraceGroupNotices
        groups={[group({ errorCount: 3, warnCount: 2 })]}
        onOpen={vi.fn()}
      />
    );
    expect(container).toBeEmptyDOMElement();
  });

  it('calls out latest runs with issues, failures first, and opens one', () => {
    const onOpen = vi.fn();
    const warning = group({ name: 'Postcode comparison', lastStatus: 'warn' });
    const failing = group({ name: 'Gas comparison', lastStatus: 'error' });
    render(<TraceGroupNotices groups={[warning, failing]} onOpen={onOpen} />);
    const [first, second] = screen.getAllByRole('button');
    expect(first).toHaveTextContent('Gas comparison');
    expect(first).toHaveTextContent('Its latest run failed.');
    expect(second).toHaveTextContent('Its latest run had warnings.');
    fireEvent.click(first);
    expect(onOpen).toHaveBeenCalledWith(failing);
  });

  it('counts the rest past three', () => {
    render(
      <TraceGroupNotices
        groups={['A', 'B', 'C', 'D', 'E'].map((name) =>
          group({ name, lastStatus: 'error' })
        )}
        onOpen={vi.fn()}
      />
    );
    expect(screen.getAllByRole('button')).toHaveLength(3);
    expect(
      screen.getByText('2 more traces had an issue on their latest run.')
    ).toBeInTheDocument();
  });
});
