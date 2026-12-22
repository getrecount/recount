import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render } from '@testing-library/react';

vi.mock('@tanstack/react-router', () => ({
  useParams: vi.fn(),
  useNavigate: vi.fn(),
  Outlet: () => null
}));

vi.mock('@/contexts/TeamContext', () => ({
  useTeam: vi.fn()
}));

import { useParams, useNavigate } from '@tanstack/react-router';
import { useTeam } from '@/contexts/TeamContext';
import type { Team } from '@/types/team';
import TeamLayout from './TeamLayout';

function makeTeam(slug: string): Team {
  return {
    id: slug,
    slug,
    name: slug,
    owner: 'u1',
    dateCreated: '',
    dateUpdated: ''
  };
}

describe('TeamLayout', () => {
  const mockNavigate = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(useNavigate).mockReturnValue(mockNavigate);
    vi.mocked(useTeam).mockReturnValue({
      teams: [],
      activeTeam: null,
      setActiveTeam: vi.fn(),
      openCreateTeam: vi.fn(),
      refetchTeams: vi.fn(),
      myRole: null,
      myRoleLoading: false,
      loading: false,
      invitations: [],
      portalProjects: [],
      portalProjectsLoading: false
    });
  });

  it('redirects to first team when teamId not found in teams', () => {
    vi.mocked(useParams).mockReturnValue({ teamId: 'unknown' });
    vi.mocked(useTeam).mockReturnValue({
      teams: [makeTeam('team-a'), makeTeam('team-b')],
      activeTeam: null,
      setActiveTeam: vi.fn(),
      openCreateTeam: vi.fn(),
      refetchTeams: vi.fn(),
      myRole: null,
      myRoleLoading: false,
      loading: false,
      invitations: [],
      portalProjects: [],
      portalProjectsLoading: false
    });

    render(<TeamLayout />);

    expect(mockNavigate).toHaveBeenCalledWith({
      to: '/$teamId',
      params: { teamId: 'team-a' },
      replace: true
    });
  });

  it('does not redirect when teamId matches a team', () => {
    vi.mocked(useParams).mockReturnValue({ teamId: 'team-a' });
    vi.mocked(useTeam).mockReturnValue({
      teams: [makeTeam('team-a')],
      activeTeam: null,
      setActiveTeam: vi.fn(),
      openCreateTeam: vi.fn(),
      refetchTeams: vi.fn(),
      myRole: null,
      myRoleLoading: false,
      loading: false,
      invitations: [],
      portalProjects: [],
      portalProjectsLoading: false
    });

    render(<TeamLayout />);

    expect(mockNavigate).not.toHaveBeenCalled();
  });

  it('does not redirect when teams list is empty', () => {
    vi.mocked(useParams).mockReturnValue({ teamId: 'unknown' });

    render(<TeamLayout />);

    expect(mockNavigate).not.toHaveBeenCalled();
  });
});
