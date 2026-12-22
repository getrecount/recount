import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render } from '@testing-library/react';

const host = vi.hoisted(() => ({
  portalTeam: undefined as string | undefined
}));
vi.mock('@/config', () => ({
  getPortalTeamSlug: () => host.portalTeam
}));

import { ThemeProvider, useForcedTheme, useTheme } from './ThemeContext';

function ShowTheme({ force = null }: { force?: 'light' | 'dark' | null }) {
  useForcedTheme(force);
  return <span>{useTheme().theme}</span>;
}

beforeEach(() => {
  localStorage.setItem('recount_theme', 'dark');
});

afterEach(() => {
  host.portalTeam = undefined;
  localStorage.clear();
  document.documentElement.classList.remove('light');
});

describe('ThemeProvider', () => {
  it("follows the visitor's preference in the app", () => {
    const { getByText } = render(
      <ThemeProvider>
        <ShowTheme />
      </ThemeProvider>
    );
    expect(getByText('dark')).toBeInTheDocument();
    expect(document.documentElement).not.toHaveClass('light');
  });

  // Before a portal's branding is in - a dark preference would paint
  // black, then flash to a light brand.
  it("is light on a portal, whatever the visitor's preference", () => {
    host.portalTeam = 'acme';
    const { getByText } = render(
      <ThemeProvider>
        <ShowTheme />
      </ThemeProvider>
    );
    expect(getByText('light')).toBeInTheDocument();
    expect(document.documentElement).toHaveClass('light');
  });

  it("takes a portal's own look once it's forced", () => {
    host.portalTeam = 'acme';
    const { getByText } = render(
      <ThemeProvider>
        <ShowTheme force="dark" />
      </ThemeProvider>
    );
    expect(getByText('dark')).toBeInTheDocument();
    expect(document.documentElement).not.toHaveClass('light');
  });
});
