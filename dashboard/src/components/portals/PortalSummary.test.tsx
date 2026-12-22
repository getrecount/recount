import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/react';

import PortalSummary from './PortalSummary';
import type { Portal, PortalProject } from '@/types/projectMember';

const portal: Portal = {
  id: 'p1',
  team: 't1',
  name: 'Acme',
  slug: 'acme',
  description: null,
  branding: null,
  projects: [],
  dateCreated: '2026-12-01T00:00:00Z',
  dateUpdated: '2026-12-10T00:00:00Z',
  url: 'https://test.recount.example/acme'
};

function facts() {
  return within(screen.getByRole('region', { name: 'Portal summary' }));
}

describe('PortalSummary', () => {
  it('gives the address to open, and to copy', () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true
    });
    render(
      <PortalSummary
        portal={portal}
        logoUrl={null}
        userCount={0}
        pendingCount={0}
      />
    );
    expect(
      facts().getByRole('link', { name: /test\.recount\.example\/acme/ })
    ).toHaveAttribute('href', portal.url);
    fireEvent.click(
      facts().getByRole('button', { name: "Copy the portal's address" })
    );
    expect(writeText).toHaveBeenCalledWith(portal.url);
  });

  it('says what it shows and who is in it', () => {
    render(
      <PortalSummary
        portal={{
          ...portal,
          projects: [
            { id: 'l1' } as PortalProject,
            { id: 'l2' } as PortalProject
          ]
        }}
        logoUrl={null}
        userCount={1}
        pendingCount={2}
      />
    );
    expect(facts().getByText('2 projects')).toBeInTheDocument();
    expect(facts().getByText(/1 user/)).toHaveTextContent('1 user · 2 invited');
  });

  it('says so when it shows nothing yet', () => {
    render(
      <PortalSummary
        portal={portal}
        logoUrl={null}
        userCount={0}
        pendingCount={0}
      />
    );
    expect(facts().getByText('No projects yet')).toBeInTheDocument();
    expect(facts().getByText('0 users')).toBeInTheDocument();
  });
});
