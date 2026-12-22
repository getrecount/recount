import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import PortalBrandMark from './PortalBrandMark';

describe('PortalBrandMark', () => {
  it("shows the portal's logo", () => {
    render(<PortalBrandMark logo="/logo.png" title="Bayside" accent={null} />);
    expect(screen.getByRole('img', { name: 'Bayside' })).toHaveAttribute(
      'src',
      '/logo.png'
    );
  });

  it("falls back to its name when the logo can't be loaded", () => {
    render(<PortalBrandMark logo="/gone.png" title="Bayside" accent={null} />);
    fireEvent.error(screen.getByRole('img', { name: 'Bayside' }));
    expect(screen.queryByRole('img')).not.toBeInTheDocument();
    expect(screen.getByText('Bayside')).toBeInTheDocument();
  });
});
