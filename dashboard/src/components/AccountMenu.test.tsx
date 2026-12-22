import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';

vi.mock('@tanstack/react-router', () => ({
  Link: ({ to, children }: { to: string; children: React.ReactNode }) => (
    <a href={to}>{children}</a>
  )
}));

const signOut = vi.fn();
vi.mock('@/auth', () => ({ useUser: vi.fn(), useSignOut: () => signOut }));

import { useUser } from '@/auth';
import { setPlugins } from '@/plugins';
import AccountMenu from './AccountMenu';

function setup(user: Record<string, unknown> | null) {
  vi.mocked(useUser).mockReturnValue({ user } as ReturnType<typeof useUser>);
  return render(<AccountMenu />);
}

const ada = {
  firstName: 'Ada',
  lastName: 'Lovelace',
  email: 'ada@example.com'
};

describe('AccountMenu', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });
  afterEach(() => setPlugins([]));

  it('names the operator, with their terms, when a plugin gives one', () => {
    setPlugins([
      {
        name: 'operator',
        operator: {
          name: 'Acme Hosting Ltd',
          legalLinks: [{ label: 'Terms', href: 'https://acme.test/terms' }]
        }
      }
    ]);
    setup(ada);
    fireEvent.click(screen.getByRole('button', { name: /Account/ }));
    expect(screen.getByText(/Acme Hosting Ltd/)).toBeInTheDocument();
    const terms = screen.getByRole('link', { name: 'Terms' });
    expect(terms).toHaveAttribute('href', 'https://acme.test/terms');
    expect(terms).toHaveAttribute('target', '_blank');
  });

  it('names no one, and links to no terms, without an operator', () => {
    const { container } = setup(ada);
    fireEvent.click(screen.getByRole('button', { name: /Account/ }));
    expect(screen.queryByText(/©/)).toBeNull();
    expect(container.querySelector('a[target="_blank"]')).toBeNull();
  });

  it('opens on the person, with their account and a way out', () => {
    setup(ada);
    const trigger = screen.getByRole('button', {
      name: 'Account - Ada Lovelace'
    });
    expect(trigger).toHaveTextContent('AL');
    fireEvent.click(trigger);
    expect(screen.getByText('ada@example.com')).toBeInTheDocument();
    expect(
      screen.getByRole('link', { name: 'Account settings' })
    ).toHaveAttribute('href', '/-/account');
    fireEvent.click(screen.getByRole('button', { name: 'Sign out' }));
    expect(signOut).toHaveBeenCalled();
  });

  it("shows plugins' items, which can close the menu", () => {
    setPlugins([
      {
        name: 'extra',
        accountMenuItems: [
          ({ className, onClose }) => (
            <button className={className} onClick={onClose}>
              Extra
            </button>
          ),
          () => null
        ]
      }
    ]);
    setup(ada);
    fireEvent.click(screen.getByRole('button', { name: /Account/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Extra' }));
    expect(screen.queryByText('ada@example.com')).toBeNull();
  });

  it('closes on Escape', () => {
    setup(ada);
    fireEvent.click(screen.getByRole('button', { name: /Account/ }));
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByText('ada@example.com')).toBeNull();
  });
});
