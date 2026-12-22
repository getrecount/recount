import { describe, it, expect, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';

import Radio from './Radio';

describe('Radio', () => {
  it('is chosen by clicking its label, one of its group at a time', () => {
    const onChange = vi.fn();
    render(
      <fieldset>
        <Radio name="audience" defaultChecked>
          The team only
        </Radio>
        <Radio name="audience" value="all" onChange={onChange}>
          Every portal
        </Radio>
      </fieldset>
    );
    fireEvent.click(screen.getByText('Every portal'));
    expect(screen.getByRole('radio', { name: 'Every portal' })).toBeChecked();
    expect(
      screen.getByRole('radio', { name: 'The team only' })
    ).not.toBeChecked();
    expect(onChange).toHaveBeenCalledTimes(1);
  });

  it("can't be chosen while disabled", () => {
    render(
      <Radio name="audience" disabled>
        Chosen portals
      </Radio>
    );
    fireEvent.click(screen.getByText('Chosen portals'));
    expect(
      screen.getByRole('radio', { name: 'Chosen portals' })
    ).not.toBeChecked();
  });
});
