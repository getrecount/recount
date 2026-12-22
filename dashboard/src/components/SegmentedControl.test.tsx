import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';

import SegmentedControl from './SegmentedControl';
import { rangeSegments } from '@/utils/traceRange';

describe('SegmentedControl', () => {
  it('marks the current option and reports a new one', () => {
    const onChange = vi.fn();
    render(
      <SegmentedControl
        label="Period"
        segments={rangeSegments}
        value={7}
        onChange={onChange}
      />
    );
    expect(screen.getByRole('button', { name: 'Last 7 days' })).toHaveAttribute(
      'aria-pressed',
      'true'
    );
    expect(
      screen.getByRole('button', { name: 'Last 30 days' })
    ).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(screen.getByRole('button', { name: 'Last 30 days' }));
    expect(onChange).toHaveBeenCalledWith(30);
  });
});
