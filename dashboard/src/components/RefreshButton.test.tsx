import { describe, it, expect, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';

import RefreshButton from './RefreshButton';

const query = (over: Partial<{ isFetching: boolean; isEnabled: boolean }>) => ({
  refetch: vi.fn(),
  isFetching: false,
  isEnabled: true,
  ...over
});

describe('RefreshButton', () => {
  it('refetches every query on the page', () => {
    const a = query({});
    const b = query({});
    render(<RefreshButton queries={[a, b]} />);

    fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));

    expect(a.refetch).toHaveBeenCalledOnce();
    expect(b.refetch).toHaveBeenCalledOnce();
  });

  it('leaves a query alone that is still waiting on its inputs', () => {
    const ready = query({});
    const waiting = query({ isEnabled: false });
    render(<RefreshButton queries={[ready, waiting]} />);

    fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));

    expect(ready.refetch).toHaveBeenCalledOnce();
    expect(waiting.refetch).not.toHaveBeenCalled();
  });

  it("can't be pressed again while any query is loading, or with none ready", () => {
    const { rerender } = render(
      <RefreshButton queries={[query({}), query({ isFetching: true })]} />
    );
    expect(screen.getByRole('button', { name: 'Refresh' })).toBeDisabled();

    rerender(<RefreshButton queries={[query({ isEnabled: false })]} />);
    expect(screen.getByRole('button', { name: 'Refresh' })).toBeDisabled();
  });
});
