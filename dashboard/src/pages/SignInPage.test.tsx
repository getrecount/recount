import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';

vi.mock('@/auth', () => ({
  useAuth: () => ({ isLoaded: true, isSignedIn: false })
}));
vi.mock('@/auth/SignInForm', () => ({ default: () => <form /> }));
vi.mock('../components/ThemeToggle', () => ({ default: () => null }));
vi.mock('@/components/Logo', () => ({ Wordmark: () => null }));

import { setPlugins } from '@/plugins';
import SignInPage from './SignInPage';

describe('SignInPage', () => {
  afterEach(() => setPlugins([]));

  it('names the operator at its foot when a plugin gives one', () => {
    setPlugins([{ name: 'operator', operator: { name: 'Acme Hosting Ltd' } }]);
    render(<SignInPage />);
    expect(screen.getByRole('contentinfo')).toHaveTextContent(
      /© \d{4} Acme Hosting Ltd/
    );
  });

  it('names no one without one', () => {
    render(<SignInPage />);
    expect(screen.queryByRole('contentinfo')).toBeNull();
  });
});
