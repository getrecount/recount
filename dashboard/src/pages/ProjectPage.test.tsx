import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

vi.mock('@tanstack/react-router', () => ({
  useParams: vi.fn(),
  useNavigate: vi.fn(),
  Outlet: () => null
}));

vi.mock('@/auth', () => ({
  useAuth: () => ({ getToken: vi.fn().mockResolvedValue('token') })
}));

vi.mock('@/api/projects', () => ({
  getProject: vi.fn()
}));

vi.mock('@/contexts/TeamContext', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('@/contexts/TeamContext')>();
  return {
    ...actual,
    useIsPortalContext: vi.fn().mockReturnValue(false)
  };
});

import { useParams, useNavigate } from '@tanstack/react-router';
import { getProject } from '@/api/projects';
import { ApiError } from '@/api/client';
import ProjectPage from './ProjectPage';

describe('ProjectPage', () => {
  const mockNavigate = vi.fn();
  let queryClient: QueryClient;

  beforeEach(() => {
    vi.clearAllMocks();
    queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } }
    });
    vi.mocked(useNavigate).mockReturnValue(mockNavigate);
    vi.mocked(useParams).mockReturnValue({
      teamId: 'my-team',
      projectSlug: 'my-project'
    });
  });

  const wrap = (ui: React.ReactElement) =>
    render(ui, {
      wrapper: ({ children }) => (
        <QueryClientProvider client={queryClient}>
          {children}
        </QueryClientProvider>
      )
    });

  it('redirects to team page on 404', async () => {
    vi.mocked(getProject).mockRejectedValue(new ApiError(404));

    wrap(<ProjectPage />);

    await waitFor(() => {
      expect(mockNavigate).toHaveBeenCalledWith({
        to: '/$teamId',
        params: { teamId: 'my-team' },
        replace: true
      });
    });
  });

  it('does not redirect on non-404 errors', async () => {
    vi.mocked(getProject).mockRejectedValue(new ApiError(500));

    wrap(<ProjectPage />);

    await waitFor(() => {
      expect(getProject).toHaveBeenCalled();
    });
    expect(mockNavigate).not.toHaveBeenCalled();
  });

  it('does not redirect on success', async () => {
    vi.mocked(getProject).mockResolvedValue({
      id: '1',
      slug: 'my-project',
      name: 'My Project',
      team: 'team-1',
      timezone: 'UTC',
      dateCreated: '',
      dateUpdated: ''
    });

    wrap(<ProjectPage />);

    await waitFor(() => {
      expect(getProject).toHaveBeenCalled();
    });
    expect(mockNavigate).not.toHaveBeenCalled();
  });
});
