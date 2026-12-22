import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/react';

import type { PortalProjectSummary } from '@/types/projectMember';

vi.mock('@tanstack/react-router', () => ({
  useParams: () => ({ portalSlug: 'acme' }),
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

const scope = vi.hoisted(() => ({
  projects: [] as PortalProjectSummary[],
  project: null as PortalProjectSummary | null,
  portalSlug: 'acme'
}));
vi.mock('@/contexts/PortalBrandingContext', () => ({
  usePortalProjects: () => ({
    projects: scope.projects,
    project: scope.project
  }),
  useRouteSlugs: () => ({
    portalSlug: scope.portalSlug,
    projectSlug: scope.project?.slug
  })
}));
vi.mock('@/hooks/usePortalOverview', () => ({
  usePortalStatus: () => ({
    data: {
      projects: [
        { slug: 'engine', total: 40, errorCount: 3, warnCount: 1 },
        { slug: 'widget', total: 4, errorCount: 0, warnCount: 2 }
      ]
    }
  })
}));
const extras = vi.hoisted(() => ({ reports: 0, recordSets: 0 }));
vi.mock('@/hooks/usePortalReports', () => ({
  usePortalReports: () => ({
    data: {
      reports: Array.from({ length: extras.reports }),
      scopedTemplates: 0
    }
  })
}));
vi.mock('@/hooks/useRecordsApi', () => ({
  usePortalRecordSets: () => ({
    data: Array.from({ length: extras.recordSets })
  })
}));
vi.mock('@/components/portal/PortalAccountMenu', () => ({
  default: () => null
}));
vi.mock('@/components/portal/PortalHomeMark', () => ({
  default: () => null
}));

import PortalSidebar from './PortalSidebar';

const engine = {
  slug: 'engine',
  label: 'Comparison Engine',
  description: null
};
const widget = { slug: 'widget', label: 'Widget', description: null };

function nav() {
  return within(screen.getByRole('navigation', { name: 'Portal' }));
}

describe('PortalSidebar', () => {
  beforeEach(() => {
    scope.projects = [engine, widget];
    scope.project = null;
    scope.portalSlug = 'acme';
    extras.reports = 0;
    extras.recordSets = 0;
  });

  it('lists the overview and each service, with what went wrong today in words', () => {
    render(<PortalSidebar />);
    expect(nav().getByRole('link', { name: 'Overview' })).toHaveAttribute(
      'href',
      '/acme'
    );
    expect(
      nav().getByRole('link', { name: /Comparison Engine/ })
    ).toHaveTextContent('3 failed');
    expect(nav().getByRole('link', { name: /Widget/ })).toHaveTextContent(
      '2 warnings'
    );
    // No service is open on the overview.
    expect(nav().queryByRole('link', { name: 'Traces' })).toBeNull();
  });

  it("opens the current service onto its pages, and only that one's", () => {
    scope.project = widget;
    scope.portalSlug = 'acme/widget';
    render(<PortalSidebar />);
    expect(nav().getByRole('link', { name: 'Traces' })).toHaveAttribute(
      'href',
      '/acme/widget/traces'
    );
    expect(nav().getByRole('link', { name: 'Summaries' })).toHaveAttribute(
      'href',
      '/acme/widget/summaries'
    );
    expect(nav().getAllByRole('link', { name: 'Traces' })).toHaveLength(1);
  });

  it('shows Records and Reports only once there is something in them', () => {
    scope.project = engine;
    scope.portalSlug = 'acme/engine';
    const { rerender } = render(<PortalSidebar />);
    expect(nav().queryByRole('link', { name: 'Records' })).toBeNull();
    expect(nav().queryByRole('link', { name: 'Reports' })).toBeNull();
    extras.reports = 1;
    extras.recordSets = 1;
    rerender(<PortalSidebar />);
    expect(nav().getByRole('link', { name: 'Records' })).toBeInTheDocument();
    expect(nav().getByRole('link', { name: 'Reports' })).toBeInTheDocument();
  });

  it("shows a one-service portal's pages without the overview", () => {
    scope.projects = [engine];
    scope.project = engine;
    scope.portalSlug = 'acme/engine';
    render(<PortalSidebar />);
    expect(nav().queryByRole('link', { name: 'Overview' })).toBeNull();
    expect(nav().getByRole('link', { name: 'Traces' })).toHaveAttribute(
      'href',
      '/acme/engine/traces'
    );
  });

  it('tells a drawer to close as a link is followed', () => {
    const onNavigate = vi.fn();
    render(<PortalSidebar onNavigate={onNavigate} />);
    fireEvent.click(nav().getByRole('link', { name: /Widget/ }));
    expect(onNavigate).toHaveBeenCalled();
  });
});
