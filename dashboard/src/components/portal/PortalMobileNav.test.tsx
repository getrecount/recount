import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';

vi.mock('@/components/portal/PortalHomeMark', () => ({
  default: () => null
}));
vi.mock('@/components/portal/PortalSidebar', () => ({
  default: ({ onNavigate }: { onNavigate?: () => void }) => (
    <a
      href="/acme/traces"
      onClick={(e) => {
        e.preventDefault();
        onNavigate?.();
      }}
    >
      Traces
    </a>
  )
}));

import PortalMobileNav from './PortalMobileNav';

function openMenu() {
  const button = screen.getByRole('button', { name: 'Open menu' });
  fireEvent.click(button);
  return button;
}

describe('PortalMobileNav', () => {
  it('opens the sidebar as a dialog, focus inside it', () => {
    render(<PortalMobileNav />);
    const button = openMenu();
    expect(button).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByRole('dialog', { name: 'Menu' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Traces' })).toHaveFocus();
  });

  it('closes on Escape, back on its button', () => {
    render(<PortalMobileNav />);
    const button = openMenu();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(button).toHaveFocus();
  });

  it('closes as a link in it is followed', () => {
    render(<PortalMobileNav />);
    openMenu();
    fireEvent.click(screen.getByRole('link', { name: 'Traces' }));
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});
