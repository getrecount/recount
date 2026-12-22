import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

vi.mock('@tanstack/react-router', () => ({
  useParams: vi.fn()
}));

vi.mock('@/auth', () => ({
  useAuth: vi.fn(),
  useUser: vi.fn()
}));

vi.mock('@/api/teams', () => ({
  getTeamMembers: vi.fn(),
  removeTeamMember: vi.fn(),
  revokeTeamInvitation: vi.fn(),
  updateTeamMemberRole: vi.fn(),
  inviteTeamMember: vi.fn()
}));

import { useParams } from '@tanstack/react-router';
import { useAuth, useUser } from '@/auth';
import {
  getTeamMembers,
  inviteTeamMember,
  updateTeamMemberRole
} from '@/api/teams';
import { ApiError } from '@/api/client';
import UsersPage from './UsersPage';

const OWNER = {
  id: 'u1',
  email: 'alice@example.com',
  firstName: 'Alice',
  lastName: 'Smith',
  role: 'owner' as const,
  status: 'active' as const,
  dateCreated: '2024-01-01'
};
const MEMBER = {
  id: 'u2',
  email: 'bob@example.com',
  firstName: 'Bob',
  lastName: 'Jones',
  role: 'member' as const,
  status: 'active' as const,
  dateCreated: '2024-01-01'
};
const ADMIN = {
  id: 'u3',
  email: 'carol@example.com',
  firstName: 'Carol',
  lastName: 'Lee',
  role: 'admin' as const,
  status: 'active' as const,
  dateCreated: '2024-01-01'
};

function setup(viewerEmail: string, members = [OWNER, MEMBER, ADMIN]) {
  vi.mocked(useParams).mockReturnValue({ teamId: 'my-team' });
  vi.mocked(useAuth).mockReturnValue({
    getToken: vi.fn().mockResolvedValue('tok')
  } as unknown as ReturnType<typeof useAuth>);
  vi.mocked(useUser).mockReturnValue({
    user: { emails: [viewerEmail] }
  } as ReturnType<typeof useUser>);
  vi.mocked(getTeamMembers).mockResolvedValue(members);
}

function wrap(ui: React.ReactElement) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } }
  });
  return render(ui, {
    wrapper: ({ children }) => (
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    )
  });
}

function getDialog() {
  return screen.getByRole('dialog');
}

describe('UsersPage', () => {
  beforeEach(() => vi.clearAllMocks());

  describe('member list', () => {
    it('renders all active members', async () => {
      setup(OWNER.email);
      wrap(<UsersPage />);
      await screen.findByText('Bob Jones');
      expect(screen.getByText('Alice Smith')).toBeInTheDocument();
      expect(screen.getByText('Carol Lee')).toBeInTheDocument();
    });
  });

  describe('Role dropdown - visibility', () => {
    it('owner sees role dropdowns for non-owner members', async () => {
      setup(OWNER.email);
      wrap(<UsersPage />);
      await screen.findByText('Bob Jones');
      // Bob (member) and Carol (admin) are editable by owner
      expect(screen.getByDisplayValue('Member')).toBeInTheDocument();
      expect(screen.getByDisplayValue('Admin')).toBeInTheDocument();
    });

    it('owner role row shows a badge, not a dropdown', async () => {
      setup(OWNER.email);
      wrap(<UsersPage />);
      await screen.findByText('Alice Smith');
      // No select for the owner row
      expect(screen.queryByDisplayValue('Owner')).not.toBeInTheDocument();
    });

    it('owner dropdown includes Owner option for each editable member', async () => {
      setup(OWNER.email, [OWNER, MEMBER]);
      wrap(<UsersPage />);
      await screen.findByText('Bob Jones');
      const select = screen.getByDisplayValue('Member');
      expect(
        within(select).getByRole('option', { name: 'Owner' })
      ).toBeInTheDocument();
    });

    it('admin dropdown does not include Owner option', async () => {
      setup(ADMIN.email, [OWNER, MEMBER, ADMIN]);
      wrap(<UsersPage />);
      await screen.findByText('Bob Jones');
      const select = screen.getByDisplayValue('Member');
      expect(
        within(select).queryByRole('option', { name: 'Owner' })
      ).not.toBeInTheDocument();
    });

    it('admin cannot edit other admin roles', async () => {
      const otherAdmin = {
        ...ADMIN,
        id: 'u4',
        email: 'dave@example.com',
        firstName: 'Dave',
        lastName: 'Kim'
      };
      setup(ADMIN.email, [OWNER, MEMBER, ADMIN, otherAdmin]);
      wrap(<UsersPage />);
      await screen.findByText('Bob Jones');
      // Only Bob (member) gets a dropdown; Dave (admin) gets a badge
      expect(screen.getByDisplayValue('Member')).toBeInTheDocument();
      expect(screen.queryByDisplayValue('Admin')).not.toBeInTheDocument();
    });

    it('regular member sees no role dropdowns', async () => {
      const viewer = {
        ...MEMBER,
        id: 'u4',
        email: 'dave@example.com',
        firstName: 'Dave',
        lastName: 'Kim'
      };
      setup(viewer.email, [OWNER, MEMBER, viewer]);
      wrap(<UsersPage />);
      await screen.findByText('Bob Jones');
      expect(screen.queryByDisplayValue('Member')).not.toBeInTheDocument();
    });
  });

  describe('Transfer ownership - via role dropdown', () => {
    it('selecting Owner opens transfer confirmation modal', async () => {
      setup(OWNER.email, [OWNER, MEMBER]);
      wrap(<UsersPage />);
      await screen.findByText('Bob Jones');

      await userEvent.selectOptions(
        screen.getByDisplayValue('Member'),
        'owner'
      );

      const dialog = getDialog();
      expect(within(dialog).getByText(/Bob Jones/i)).toBeInTheDocument();
      expect(
        within(dialog).getByText(/you will be demoted to admin/i)
      ).toBeInTheDocument();
    });

    it('confirming transfer calls API with owner role and closes modal', async () => {
      vi.mocked(updateTeamMemberRole).mockResolvedValue(undefined);
      setup(OWNER.email, [OWNER, MEMBER]);
      wrap(<UsersPage />);
      await screen.findByText('Bob Jones');

      await userEvent.selectOptions(
        screen.getByDisplayValue('Member'),
        'owner'
      );
      await userEvent.click(
        within(getDialog()).getByRole('button', { name: 'Transfer ownership' })
      );

      await waitFor(() => {
        expect(updateTeamMemberRole).toHaveBeenCalledWith(
          'tok',
          'my-team',
          MEMBER.id,
          'owner'
        );
      });
      await waitFor(() => {
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      });
    });

    it('cancelling transfer modal does not call API', async () => {
      setup(OWNER.email, [OWNER, MEMBER]);
      wrap(<UsersPage />);
      await screen.findByText('Bob Jones');

      await userEvent.selectOptions(
        screen.getByDisplayValue('Member'),
        'owner'
      );
      await userEvent.click(
        within(getDialog()).getByRole('button', { name: 'Cancel' })
      );

      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      expect(updateTeamMemberRole).not.toHaveBeenCalled();
    });

    it('shows API error in modal on failure without closing', async () => {
      vi.mocked(updateTeamMemberRole).mockRejectedValue(
        new ApiError(403, 'This user already owns a free team.')
      );
      setup(OWNER.email, [OWNER, MEMBER]);
      wrap(<UsersPage />);
      await screen.findByText('Bob Jones');

      await userEvent.selectOptions(
        screen.getByDisplayValue('Member'),
        'owner'
      );
      await userEvent.click(
        within(getDialog()).getByRole('button', { name: 'Transfer ownership' })
      );

      await screen.findByText('This user already owns a free team.');
      expect(screen.getByRole('dialog')).toBeInTheDocument();
    });
  });

  describe('Inline role change', () => {
    it('owner changing member to admin calls API immediately without modal', async () => {
      vi.mocked(updateTeamMemberRole).mockResolvedValue(undefined);
      setup(OWNER.email, [OWNER, MEMBER]);
      wrap(<UsersPage />);
      await screen.findByText('Bob Jones');

      await userEvent.selectOptions(
        screen.getByDisplayValue('Member'),
        'admin'
      );

      await waitFor(() => {
        expect(updateTeamMemberRole).toHaveBeenCalledWith(
          'tok',
          'my-team',
          MEMBER.id,
          'admin'
        );
      });
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });

    it('owner changing member to developer calls API immediately', async () => {
      vi.mocked(updateTeamMemberRole).mockResolvedValue(undefined);
      setup(OWNER.email, [OWNER, MEMBER]);
      wrap(<UsersPage />);
      await screen.findByText('Bob Jones');

      await userEvent.selectOptions(
        screen.getByDisplayValue('Member'),
        'developer'
      );

      await waitFor(() => {
        expect(updateTeamMemberRole).toHaveBeenCalledWith(
          'tok',
          'my-team',
          MEMBER.id,
          'developer'
        );
      });
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });

    it('admin can change member role without modal', async () => {
      vi.mocked(updateTeamMemberRole).mockResolvedValue(undefined);
      setup(ADMIN.email, [OWNER, MEMBER, ADMIN]);
      wrap(<UsersPage />);
      await screen.findByText('Bob Jones');

      await userEvent.selectOptions(
        screen.getByDisplayValue('Member'),
        'developer'
      );

      await waitFor(() => {
        expect(updateTeamMemberRole).toHaveBeenCalledWith(
          'tok',
          'my-team',
          MEMBER.id,
          'developer'
        );
      });
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });

    it('selecting the same role does not call API', async () => {
      setup(OWNER.email, [OWNER, MEMBER]);
      wrap(<UsersPage />);
      await screen.findByText('Bob Jones');

      await userEvent.selectOptions(
        screen.getByDisplayValue('Member'),
        'member'
      );

      expect(updateTeamMemberRole).not.toHaveBeenCalled();
    });
  });

  describe('Remove member - visibility', () => {
    it('owner sees Remove button for all non-owner members', async () => {
      setup(OWNER.email);
      wrap(<UsersPage />);
      await screen.findByText('Bob Jones');
      expect(screen.getAllByRole('button', { name: 'Remove' })).toHaveLength(2);
    });

    it('admin sees Remove for members but not for other admins', async () => {
      setup(ADMIN.email, [OWNER, MEMBER, ADMIN]);
      wrap(<UsersPage />);
      await screen.findByText('Bob Jones');
      // Carol is the viewer - no self-action; Bob (member) gets Remove
      expect(screen.getAllByRole('button', { name: 'Remove' })).toHaveLength(1);
    });
  });

  describe('inviting', () => {
    async function invite(address: string) {
      setup(OWNER.email);
      wrap(<UsersPage />);
      await userEvent.click(
        await screen.findByRole('button', { name: /Invite member/ })
      );
      await userEvent.type(
        within(getDialog()).getByLabelText('Email address'),
        address
      );
      await userEvent.click(
        within(getDialog()).getByRole('button', { name: 'Send invite' })
      );
    }

    it('sends the address typed, without the spaces around it', async () => {
      vi.mocked(inviteTeamMember).mockResolvedValue(undefined);
      await invite('  dana@example.com ');
      await waitFor(() =>
        expect(inviteTeamMember).toHaveBeenCalledWith(
          'tok',
          'my-team',
          'dana@example.com',
          'member'
        )
      );
    });

    it("doesn't send an address that isn't one, and says why", async () => {
      await invite('bob@example');
      expect(
        within(getDialog()).getByText('Enter a valid email address.')
      ).toBeInTheDocument();
      expect(inviteTeamMember).not.toHaveBeenCalled();
    });
  });
});
