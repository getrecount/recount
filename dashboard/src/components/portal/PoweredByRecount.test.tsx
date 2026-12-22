import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import PoweredByRecount from './PoweredByRecount';

describe('PoweredByRecount', () => {
  it('links to the Recount site in a new tab', () => {
    render(<PoweredByRecount />);
    const link = screen.getByRole('link', { name: 'Powered by Recount' });
    expect(link).toHaveAttribute('href', 'https://recount.refactor.gg');
    expect(link).toHaveAttribute('target', '_blank');
    expect(link).toHaveAttribute('rel', 'noopener noreferrer');
  });
});
