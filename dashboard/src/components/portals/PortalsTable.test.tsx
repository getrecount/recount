import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';

import PortalsTable from './PortalsTable';
import type { Portal } from '@/types/projectMember';

const portal: Portal = {
  id: 'p1',
  team: 't1',
  name: 'Acme',
  slug: 'acme',
  description: 'Plans for Acme customers',
  branding: null,
  projects: [],
  memberCount: 2,
  invitationCount: 1,
  dateCreated: '2026-12-01T00:00:00Z',
  dateUpdated: '2026-12-10T00:00:00Z',
  url: 'https://test.recount.example/acme'
};

function setup() {
  const onOpen = vi.fn();
  render(
    <PortalsTable portals={[portal]} logoUrlOf={() => null} onOpen={onOpen} />
  );
  return { onOpen };
}

describe('PortalsTable', () => {
  it("opens the portal's page from its row, or its name by keyboard", () => {
    const { onOpen } = setup();
    fireEvent.click(screen.getByText('Plans for Acme customers'));
    expect(onOpen).toHaveBeenCalledWith(portal);
    onOpen.mockClear();
    fireEvent.click(screen.getByRole('button', { name: 'Acme' }));
    expect(onOpen).toHaveBeenCalledTimes(1);
  });

  it('links to the portal itself in a new tab, without opening its page', () => {
    const { onOpen } = setup();
    const link = screen.getByRole('link', { name: 'Open Acme portal' });
    expect(link).toHaveAttribute('href', portal.url);
    expect(link).toHaveAttribute('target', '_blank');
    fireEvent.click(link);
    expect(onOpen).not.toHaveBeenCalled();
  });

  it('flags pending invitations beside the user count', () => {
    setup();
    expect(screen.getByText('· 1 pending')).toBeInTheDocument();
  });
});
