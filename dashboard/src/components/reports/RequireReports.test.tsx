import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';

const feature = vi.hoisted(() => ({
  enabled: false,
  loading: false,
  error: false
}));
vi.mock('@/hooks/useReportsFeature', () => ({
  useReportsFeature: () => feature
}));
vi.mock('@/contexts/TeamContext', () => ({
  useTeam: () => ({ activeTeam: { slug: 'acme' }, myRole: 'owner' })
}));
vi.mock('@tanstack/react-router', () => ({
  Link: ({ to, children }: { to: string; children: React.ReactNode }) => (
    <a href={to}>{children}</a>
  )
}));

import { setPlugins } from '@/plugins';
import RequireReports from './RequireReports';

function renderGate() {
  return render(
    <RequireReports>
      <p>Report page</p>
    </RequireReports>
  );
}

afterEach(() => setPlugins([]));

beforeEach(() => {
  feature.enabled = false;
  feature.loading = false;
  feature.error = false;
});

describe('RequireReports', () => {
  it('shows the page to a team with reports', () => {
    feature.enabled = true;
    renderGate();
    expect(screen.getByText('Report page')).toBeInTheDocument();
  });

  it('says the team has none instead without them', () => {
    renderGate();
    expect(
      screen.getByText("Your team doesn't have reports")
    ).toBeInTheDocument();
    expect(screen.queryByText('Report page')).not.toBeInTheDocument();
    // No plugin to give a link.
    expect(screen.queryByRole('link')).not.toBeInTheDocument();
  });

  it("shows a plugin's link", () => {
    setPlugins([
      {
        name: 'example',
        unavailableLink: (team) => ({
          label: 'Find out more',
          to: `/${team}/more`
        })
      }
    ]);
    renderGate();
    expect(screen.getByRole('link', { name: 'Find out more' })).toHaveAttribute(
      'href',
      '/acme/more'
    );
  });

  it("doesn't call a failed check a missing feature", () => {
    feature.error = true;
    renderGate();
    expect(
      screen.getByText(/Couldn't check what your team has/)
    ).toBeInTheDocument();
    expect(
      screen.queryByText("Your team doesn't have reports")
    ).not.toBeInTheDocument();
  });

  it('shows neither while it loads', () => {
    feature.loading = true;
    const { container } = renderGate();
    expect(container).toBeEmptyDOMElement();
  });
});
