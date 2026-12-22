import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';

const navigate = vi.fn();
vi.mock('@tanstack/react-router', () => ({
  Link: ({
    to,
    params,
    children,
    'aria-label': label
  }: {
    to: string;
    params: { projectSlug: string };
    children: React.ReactNode;
    'aria-label'?: string;
  }) => (
    <a href={to.replace('$projectSlug', params.projectSlug)} aria-label={label}>
      {children}
    </a>
  ),
  useNavigate: () => navigate
}));

import ProjectsTable from './ProjectsTable';
import type { Project, ProjectActivity } from '@/types/project';

const project = (slug: string, name: string): Project => ({
  id: slug,
  slug,
  name,
  team: 't1',
  timezone: 'UTC',
  dateCreated: '2026-09-01T00:00:00.000Z',
  dateUpdated: '2026-09-01T00:00:00.000Z'
});

const activity: ProjectActivity = {
  projectId: 'checkout',
  lastTraceAt: null,
  days: [
    { date: '2026-12-04', count: 2 },
    { date: '2026-12-05', count: 3 }
  ]
};

function setup({
  showSettings = true,
  activityOf = () => activity
}: {
  showSettings?: boolean;
  activityOf?: () => ProjectActivity | null | undefined;
} = {}) {
  return render(
    <ProjectsTable
      teamSlug="acme"
      projects={[project('checkout', 'Checkout')]}
      activityOf={activityOf}
      showSettings={showSettings}
    />
  );
}

describe('ProjectsTable', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("shows each project's traces over 30 days and when it last saw one", () => {
    setup();
    expect(
      screen.getByRole('img', { name: '5 traces in the last 2 days' })
    ).toBeInTheDocument();
    expect(screen.getByText('No traces yet')).toBeInTheDocument();
  });

  it("marks activity that couldn't be loaded, rather than drawing none", () => {
    setup({ activityOf: () => null });
    expect(screen.queryByRole('img')).toBeNull();
    expect(screen.getAllByText('-')).toHaveLength(2);
  });

  it('opens a project from its row', () => {
    setup();
    fireEvent.click(screen.getByText('Checkout'));
    expect(navigate).toHaveBeenCalledWith({
      to: '/$teamId/$projectSlug/traces',
      params: { teamId: 'acme', projectSlug: 'checkout' },
      search: { page: 1 }
    });
  });

  it("links to a project's traces and settings without also opening the row", () => {
    setup();
    expect(screen.getByRole('link', { name: 'Traces' })).toHaveAttribute(
      'href',
      '/$teamId/checkout/traces'
    );
    fireEvent.click(screen.getByRole('link', { name: 'Checkout settings' }));
    expect(navigate).not.toHaveBeenCalled();
  });

  it("leaves settings out for those who can't change them", () => {
    setup({ showSettings: false });
    expect(
      screen.queryByRole('link', { name: 'Checkout settings' })
    ).toBeNull();
    expect(screen.getByRole('link', { name: 'Traces' })).toBeInTheDocument();
  });
});
