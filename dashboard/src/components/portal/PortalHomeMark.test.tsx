import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';

const params = vi.hoisted(() => ({ portalSlug: 'acme' as string | undefined }));
vi.mock('@tanstack/react-router', () => ({
  useParams: () => params,
  Link: ({
    to,
    onClick,
    children,
    'aria-label': ariaLabel
  }: {
    to: string;
    onClick?: () => void;
    children: React.ReactNode;
    'aria-label'?: string;
  }) => (
    <a
      href={to}
      aria-label={ariaLabel}
      onClick={(e) => {
        e.preventDefault();
        onClick?.();
      }}
    >
      {children}
    </a>
  )
}));
vi.mock('@/contexts/PortalBrandingContext', () => ({
  usePortalBranding: () => ({ title: 'Acme', logo: null, accent: null })
}));
vi.mock('@/contexts/SidebarNavContext', () => ({
  useProjectName: () => 'Comparison Engine'
}));

import PortalHomeMark from './PortalHomeMark';

describe('PortalHomeMark', () => {
  beforeEach(() => {
    params.portalSlug = 'acme';
  });

  it("leads to the portal's home, named for it", () => {
    const onNavigate = vi.fn();
    render(<PortalHomeMark onNavigate={onNavigate} />);
    const link = screen.getByRole('link', { name: 'Acme home' });
    expect(link).toHaveAttribute('href', '/acme');
    fireEvent.click(link);
    expect(onNavigate).toHaveBeenCalled();
  });

  it('is just the mark outside a portal', () => {
    params.portalSlug = undefined;
    render(<PortalHomeMark />);
    expect(screen.queryByRole('link')).toBeNull();
    expect(screen.getByText('Acme')).toBeInTheDocument();
  });
});
