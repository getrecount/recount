import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render } from '@testing-library/react';

const state = vi.hoisted(() => ({
  pathname: '/energy/grid/traces',
  branding: null as { title: string | null } | null,
  projectName: null as string | null,
  pageName: null as string | null,
  isNotFound: false,
  unavailableMessage: null as string | null
}));

vi.mock('@tanstack/react-router', () => ({
  useRouterState: ({
    select
  }: {
    select: (s: { location: { pathname: string } }) => string;
  }) => select({ location: { pathname: state.pathname } })
}));
vi.mock('@/contexts/PortalBrandingContext', () => ({
  usePortalBranding: () => state.branding,
  usePortalAccessStatus: () => ({
    isNotFound: state.isNotFound,
    unavailableMessage: state.unavailableMessage
  })
}));
vi.mock('@/contexts/SidebarNavContext', () => ({
  useProjectName: () => state.projectName,
  useCurrentPageName: () => state.pageName
}));

import PortalDocumentTitle from './PortalDocumentTitle';

beforeEach(() => {
  Object.assign(state, {
    pathname: '/energy/grid/traces',
    branding: null,
    projectName: null,
    pageName: null,
    isNotFound: false,
    unavailableMessage: null
  });
  document.title = 'before';
});

describe('PortalDocumentTitle', () => {
  it("names the tab after the page and the portal's branded title", () => {
    state.branding = { title: 'Acme Energy' };
    state.projectName = 'energy-prod';
    render(<PortalDocumentTitle />);
    expect(document.title).toBe('Traces | Acme Energy');
  });

  it("falls back to the project's name without a branded title", () => {
    state.branding = { title: null };
    state.projectName = 'Energy';
    state.pathname = '/energy/grid/summaries';
    render(<PortalDocumentTitle />);
    expect(document.title).toBe('Summaries | Energy');
  });

  it("prefers the page's own name - a trace, a record, a report", () => {
    state.branding = { title: 'Acme Energy' };
    state.pathname = '/energy/grid/reports/r1';
    state.pageName = 'Monthly health: Oct 2026';
    render(<PortalDocumentTitle />);
    expect(document.title).toBe('Monthly health: Oct 2026 | Acme Energy');
  });

  it('never says Recount, even with nothing known yet', () => {
    state.pathname = '/energy';
    render(<PortalDocumentTitle />);
    expect(document.title).toBe('');
  });

  it("says the portal's unavailable when it couldn't be loaded", () => {
    state.unavailableMessage = 'This portal is not available.';
    render(<PortalDocumentTitle />);
    expect(document.title).toBe('Portal unavailable');
  });

  it('leaves the tab to the not-found page', () => {
    state.isNotFound = true;
    render(<PortalDocumentTitle />);
    expect(document.title).toBe('before');
  });
});
