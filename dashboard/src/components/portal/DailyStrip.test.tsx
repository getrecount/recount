import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';

import DailyStrip from './DailyStrip';
import { fillDays } from '@/utils/portalStatus';

describe('DailyStrip', () => {
  const week = fillDays([], '2026-10-05', '2026-10-11');

  it('calls the last day today when it is', () => {
    render(<DailyStrip days={week} today="2026-10-11" />);
    expect(screen.getByText('Today')).toBeInTheDocument();
  });

  it('names the last day when the days end before today', () => {
    render(<DailyStrip days={week} today="2026-11-20" />);
    expect(screen.queryByText('Today')).toBeNull();
    expect(screen.getByText('Sun')).toBeInTheDocument();
  });

  it('leaves out the day labels when compact, still describing each day', () => {
    const days = fillDays(
      [{ date: '2026-10-11', total: 5, errorCount: 2, warnCount: 0 }],
      '2026-10-05',
      '2026-10-11'
    );
    render(<DailyStrip days={days} today="2026-10-11" compact />);
    expect(screen.queryByText('Today')).toBeNull();
    expect(screen.getAllByRole('listitem')).toHaveLength(7);
    expect(screen.getByRole('list')).toHaveTextContent('2 failed');
  });
});
