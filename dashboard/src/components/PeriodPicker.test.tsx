import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';

import PeriodPicker from './PeriodPicker';

const TODAY = '2026-10-15';
const day = (label: string) => screen.getByRole('button', { name: label });

function renderPicker(value: Parameters<typeof PeriodPicker>[0]['value']) {
  const onChange = vi.fn();
  render(<PeriodPicker value={value} onChange={onChange} today={TODAY} />);
  return onChange;
}

describe('PeriodPicker', () => {
  it('offers the last 7, 14 and 30 days', () => {
    const onChange = renderPicker({ days: 7 });

    expect(day('Last 7 days')).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(day('Last 30 days'));
    expect(onChange).toHaveBeenCalledWith({ days: 30 });
  });

  it('picks days on a calendar, in either order', () => {
    const onChange = renderPicker({ days: 7 });

    fireEvent.click(day('Choose dates'));
    expect(
      screen.getByRole('dialog', { name: 'Choose dates' })
    ).toBeInTheDocument();
    expect(screen.getByText('October 2026')).toBeInTheDocument();

    // The later day first - it's still the end of the span.
    fireEvent.click(day('Friday 9 October 2026'));
    expect(screen.getByText('Now pick the last day')).toBeInTheDocument();
    fireEvent.click(day('Saturday 3 October 2026'));

    expect(onChange).toHaveBeenCalledWith({
      from: '2026-10-03',
      to: '2026-10-09'
    });
    // Closed once picked.
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('picks a single day by clicking it twice', () => {
    const onChange = renderPicker({ days: 7 });

    fireEvent.click(day('Choose dates'));
    fireEvent.click(day('Monday 12 October 2026'));
    fireEvent.click(day('Monday 12 October 2026'));

    expect(onChange).toHaveBeenCalledWith({
      from: '2026-10-12',
      to: '2026-10-12'
    });
  });

  it('reaches back to earlier months, but not past today', () => {
    const onChange = renderPicker({ days: 7 });

    fireEvent.click(day('Choose dates'));
    expect(day('Friday 16 October 2026')).toBeDisabled();
    expect(day('Next month')).toBeDisabled();

    fireEvent.click(day('Previous month'));
    fireEvent.click(day('Tuesday 1 September 2026'));
    fireEvent.click(day('Next month'));
    fireEvent.click(day('Thursday 15 October 2026'));

    expect(onChange).toHaveBeenCalledWith({
      from: '2026-09-01',
      to: '2026-10-15'
    });
  });

  it('shows picked days in place of a preset', () => {
    renderPicker({ from: '2026-09-28', to: '2026-10-04' });

    expect(day('Last 7 days')).toHaveAttribute('aria-pressed', 'false');
    const picked = day('Dates: 28 Sep – 4 Oct. Choose other dates');
    expect(picked).toHaveAttribute('aria-pressed', 'true');

    // And opens on them.
    fireEvent.click(picked);
    expect(screen.getByText('October 2026')).toBeInTheDocument();
    expect(
      screen
        .getAllByRole('gridcell', { selected: true })
        .map((c) => c.textContent)
    ).toEqual(['1', '2', '3', '4']);
  });

  it('moves between days with the arrow keys', () => {
    renderPicker({ days: 7 });

    fireEvent.click(day('Choose dates'));
    // Opens on today.
    expect(document.activeElement).toBe(day('Thursday 15 October 2026'));

    fireEvent.keyDown(document.activeElement!, { key: 'ArrowUp' });
    expect(day('Thursday 8 October 2026')).toHaveAttribute('tabindex', '0');
    // Past today it stays on today.
    fireEvent.keyDown(day('Thursday 8 October 2026'), { key: 'PageDown' });
    expect(day('Thursday 15 October 2026')).toHaveAttribute('tabindex', '0');
  });

  it('goes back to its button when Escape closes it', () => {
    renderPicker({ days: 7 });

    fireEvent.click(day('Choose dates'));
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });

    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(day('Choose dates'));
  });

  it('opens days older than it offers on the earliest month it does', () => {
    renderPicker({ from: '2024-03-01', to: '2024-03-05' });

    fireEvent.click(day('Dates: 1–5 Mar 2024. Choose other dates'));
    // 366 days, today among them, back from 15 October 2026.
    expect(screen.getByText('October 2025')).toBeInTheDocument();
    expect(document.activeElement).toBe(day('Wednesday 15 October 2025'));
  });
});
