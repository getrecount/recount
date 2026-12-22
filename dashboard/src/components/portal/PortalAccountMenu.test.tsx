import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';

const signOut = vi.hoisted(() => vi.fn());
const user = vi.hoisted(() => ({
  current: {
    fullName: 'Jordan Lee',
    email: 'jordan@example.com'
  } as unknown
}));
vi.mock('@/auth', () => ({
  useUser: () => ({ user: user.current }),
  useSignOut: () => signOut
}));

import PortalAccountMenu from './PortalAccountMenu';

describe('PortalAccountMenu', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    user.current = {
      fullName: 'Jordan Lee',
      email: 'jordan@example.com'
    };
  });

  it("shows who's signed in, and signs out back to the portal", () => {
    render(<PortalAccountMenu homePath="/acme/traces" />);
    fireEvent.click(
      screen.getByRole('button', { name: 'Account: Jordan Lee' })
    );
    expect(screen.getByText('jordan@example.com')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('menuitem', { name: 'Sign out' }));
    expect(signOut).toHaveBeenCalledWith({ redirectUrl: '/acme/traces' });
  });

  it('closes on Escape', () => {
    render(<PortalAccountMenu homePath="/acme/traces" />);
    fireEvent.click(screen.getByRole('button', { name: /Account/ }));
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('menu')).toBeNull();
  });

  it('closes on Escape from the menu, back on its button', () => {
    render(<PortalAccountMenu homePath="/acme/traces" />);
    const button = screen.getByRole('button', { name: /Account/ });
    fireEvent.click(button);
    const item = screen.getByRole('menuitem', { name: 'Sign out' });
    item.focus();
    fireEvent.keyDown(item, { key: 'Escape' });
    expect(screen.queryByRole('menu')).toBeNull();
    expect(button).toHaveFocus();
  });

  it('closes when focus moves on past it', () => {
    render(
      <>
        <PortalAccountMenu homePath="/acme/traces" />
        <button>Elsewhere</button>
      </>
    );
    fireEvent.click(screen.getByRole('button', { name: /Account/ }));
    fireEvent.blur(screen.getByRole('menuitem', { name: 'Sign out' }), {
      relatedTarget: screen.getByRole('button', { name: 'Elsewhere' })
    });
    expect(screen.queryByRole('menu')).toBeNull();
  });

  it('stays open when a click moves focus nowhere', () => {
    render(<PortalAccountMenu homePath="/acme/traces" />);
    const button = screen.getByRole('button', { name: /Account/ });
    fireEvent.click(button);
    fireEvent.blur(button, { relatedTarget: null });
    expect(screen.getByRole('menu')).toBeInTheDocument();
  });

  it('falls back to the email without a name', () => {
    user.current = {
      fullName: null,
      email: 'jordan@example.com'
    };
    render(<PortalAccountMenu homePath="/acme/traces" />);
    expect(
      screen.getByRole('button', { name: 'Account: jordan@example.com' })
    ).toHaveTextContent('JO');
  });
});
