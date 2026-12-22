import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';

vi.mock('@tanstack/react-router', () => ({
  useParams: () => ({ token: 'tok_abc' })
}));
vi.mock('@/contexts/ThemeContext', () => ({
  useTheme: () => ({ theme: 'light' })
}));
vi.mock('@/api/projectMembers', () => ({
  getProjectInvitationByToken: vi.fn()
}));

import { getProjectInvitationByToken } from '@/api/projectMembers';
import ProjectInviteAcceptPage from './ProjectInviteAcceptPage';

const inviteUrl = 'https://portal.northwind.example/harbour/-/invite/tok_abc';
const replace = vi.fn();

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal('location', { ...window.location, replace });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('ProjectInviteAcceptPage', () => {
  it("sends them on to the invitation on the portal's own host", async () => {
    vi.mocked(getProjectInvitationByToken).mockResolvedValue({
      inviteUrl
    } as Awaited<ReturnType<typeof getProjectInvitationByToken>>);
    render(<ProjectInviteAcceptPage />);

    await waitFor(() => expect(replace).toHaveBeenCalledWith(inviteUrl));
    expect(getProjectInvitationByToken).toHaveBeenCalledWith('tok_abc');
  });

  it('says when the invitation is gone', async () => {
    vi.mocked(getProjectInvitationByToken).mockResolvedValue(null);
    render(<ProjectInviteAcceptPage />);

    expect(await screen.findByText('Invitation not found')).toBeInTheDocument();
    expect(replace).not.toHaveBeenCalled();
  });

  it("says when it can't be looked up, rather than loading forever", async () => {
    vi.mocked(getProjectInvitationByToken).mockRejectedValue(
      new TypeError('Failed to fetch')
    );
    render(<ProjectInviteAcceptPage />);

    expect(await screen.findByText('Something went wrong')).toBeInTheDocument();
  });
});
