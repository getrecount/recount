import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { MetadataEntry } from './MetadataEntry';

describe('MetadataEntry', () => {
  it('labels the value, and copies it on click', async () => {
    const user = userEvent.setup();
    const writeText = vi
      .spyOn(navigator.clipboard, 'writeText')
      .mockResolvedValue();
    render(<MetadataEntry metaKey="orderId" value="ORD-1042" />);
    expect(screen.getByText('orderId')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'ORD-1042' }));
    expect(writeText).toHaveBeenCalledWith('ORD-1042');
    expect(screen.getByText('Copied!')).toBeInTheDocument();
  });
});
