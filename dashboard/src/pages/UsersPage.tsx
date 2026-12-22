import { useState } from 'react';
import { useAuth, useUser } from '@/auth';
import { useParams } from '@tanstack/react-router';
import { UserPlus } from 'lucide-react';
import { useQuery, useQueryClient } from '@tanstack/react-query';

import Badge from '@/components/Badge';
import Button from '@/components/Button';
import PageHeader, {
  PageBody,
  PageHeaderButton,
  SectionHeader
} from '@/components/PageHeader';
import DeleteModal from '@/components/DeleteModal';
import FormField from '@/components/FormField';
import Modal from '@/components/Modal';
import SelectField from '@/components/SelectField';
import Table, { type Column } from '@/components/Table';
import { TableSkeleton } from '@/components/Skeleton';
import {
  getTeamMembers,
  inviteTeamMember,
  removeTeamMember,
  revokeTeamInvitation,
  updateTeamMemberRole
} from '@/api/teams';
import { queryKeys } from '@/api/queryKeys';
import { ApiError } from '@/api/client';
import { formatRelativeTime } from '@/utils/format';
import { INVALID_EMAIL, isEmail } from '@/utils/email';
import type { TeamMember, TeamMemberRole } from '@/types/member';
import Select from '@/components/Select';

const ROLE_LABELS: Record<TeamMemberRole, string> = {
  owner: 'Owner',
  admin: 'Admin',
  developer: 'Developer',
  member: 'Member'
};

export default function UsersPage() {
  const { teamId } = useParams({ strict: false });
  const { getToken } = useAuth();
  const { user } = useUser();
  const queryClient = useQueryClient();

  const [memberToRemove, setMemberToRemove] = useState<TeamMember | null>(null);
  const [memberToTransfer, setMemberToTransfer] = useState<TeamMember | null>(
    null
  );
  const [transferring, setTransferring] = useState(false);
  const [transferError, setTransferError] = useState('');
  const [changingRoleMemberId, setChangingRoleMemberId] = useState<
    string | null
  >(null);
  const [inviteToRevoke, setInviteToRevoke] = useState<TeamMember | null>(null);
  const [inviteOpen, setInviteOpen] = useState(false);
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<TeamMemberRole>('member');
  const [inviting, setInviting] = useState(false);
  const [error, setError] = useState('');

  const membersQuery = useQuery({
    queryKey: queryKeys.teamMembers(teamId!),
    queryFn: async ({ signal }) => {
      const token = await getToken();
      if (!token) {
        throw new Error('Not authenticated');
      }
      return getTeamMembers(token, teamId!, signal);
    },
    enabled: !!teamId
  });

  const members = membersQuery.data ?? [];
  const myEmail = user?.emails[0];
  const myRole = members.find((m) => m.email === myEmail)?.role ?? null;
  const canManage = myRole === 'owner' || myRole === 'admin';

  async function confirmRemoveMember() {
    if (!memberToRemove) {
      return;
    }
    const token = await getToken();
    if (!token || !teamId) {
      return;
    }
    await removeTeamMember(token, teamId, memberToRemove.id);
    await queryClient.invalidateQueries({
      queryKey: queryKeys.teamMembers(teamId)
    });
    setMemberToRemove(null);
  }

  async function confirmTransferOwnership() {
    if (!memberToTransfer) {
      return;
    }
    const token = await getToken();
    if (!token || !teamId) {
      return;
    }
    setTransferring(true);
    setTransferError('');
    try {
      await updateTeamMemberRole(token, teamId, memberToTransfer.id, 'owner');
      await queryClient.invalidateQueries({
        queryKey: queryKeys.teamMembers(teamId)
      });
      setMemberToTransfer(null);
    } catch (err) {
      setTransferError(
        err instanceof ApiError
          ? err.message
          : 'Failed to transfer ownership. Please try again.'
      );
    } finally {
      setTransferring(false);
    }
  }

  async function handleRoleChange(member: TeamMember, newRole: TeamMemberRole) {
    if (newRole === member.role) {
      return;
    }
    if (newRole === 'owner') {
      setTransferError('');
      setMemberToTransfer(member);
      return;
    }
    const token = await getToken();
    if (!token || !teamId) {
      return;
    }
    setChangingRoleMemberId(member.id);
    try {
      await updateTeamMemberRole(token, teamId, member.id, newRole);
      await queryClient.invalidateQueries({
        queryKey: queryKeys.teamMembers(teamId)
      });
    } finally {
      setChangingRoleMemberId(null);
    }
  }

  async function confirmRevokeInvitation() {
    if (!inviteToRevoke) {
      return;
    }
    const token = await getToken();
    if (!token || !teamId) {
      return;
    }
    await revokeTeamInvitation(token, teamId, inviteToRevoke.id);
    await queryClient.invalidateQueries({
      queryKey: queryKeys.teamMembers(teamId)
    });
    setInviteToRevoke(null);
  }

  async function handleInvite(e: React.FormEvent) {
    e.preventDefault();
    const to = email.trim();
    if (!isEmail(to)) {
      setError(INVALID_EMAIL);
      return;
    }
    setError('');
    setInviting(true);
    try {
      const token = await getToken();
      if (!token || !teamId) {
        return;
      }
      await inviteTeamMember(token, teamId, to, role);
      await queryClient.invalidateQueries({
        queryKey: queryKeys.teamMembers(teamId)
      });
      closeModal();
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : 'Failed to send invitation. Please try again.'
      );
    } finally {
      setInviting(false);
    }
  }

  function closeModal() {
    setInviteOpen(false);
    setEmail('');
    setRole('member');
    setError('');
  }

  const activeMembers = members.filter((m) => m.status === 'active');
  const pendingInvites = members.filter((m) => m.status === 'pending');

  const memberColumns: Column<TeamMember>[] = [
    {
      key: 'name',
      header: 'Name',
      render: (m) => (
        <span className="font-medium">
          {m.firstName} {m.lastName}
        </span>
      )
    },
    {
      key: 'email',
      header: 'Email',
      render: (m) => <span className="text-text-secondary">{m.email}</span>
    },
    {
      key: 'role',
      header: 'Role',
      render: (m) => {
        const canEditRole =
          canManage &&
          m.role !== 'owner' &&
          m.email !== myEmail &&
          (myRole === 'owner' || m.role !== 'admin');
        if (!canEditRole) {
          return <Badge label={ROLE_LABELS[m.role]} variant="neutral" />;
        }
        const roleOptions: TeamMemberRole[] =
          myRole === 'owner'
            ? ['owner', 'admin', 'developer', 'member']
            : ['admin', 'developer', 'member'];
        return (
          <Select
            value={m.role}
            disabled={changingRoleMemberId === m.id}
            onChange={(e) =>
              handleRoleChange(m, e.target.value as TeamMemberRole)
            }
            size="sm"
          >
            {roleOptions.map((r) => (
              <option key={r} value={r}>
                {ROLE_LABELS[r]}
              </option>
            ))}
          </Select>
        );
      }
    },
    ...(canManage
      ? [
          {
            key: 'actions',
            header: '',
            render: (m: TeamMember) => {
              if (m.role === 'owner' || m.email === myEmail) {
                return null;
              }
              const canRemove =
                myRole === 'owner' ||
                (myRole === 'admin' && m.role !== 'admin');
              if (!canRemove) {
                return null;
              }
              return (
                <div className="flex justify-end">
                  <button
                    onClick={() => setMemberToRemove(m)}
                    className="text-xs text-danger hover:underline"
                  >
                    Remove
                  </button>
                </div>
              );
            }
          }
        ]
      : [])
  ];

  const inviteColumns: Column<TeamMember>[] = [
    {
      key: 'email',
      header: 'Email',
      render: (m) => <span className="text-text-secondary">{m.email}</span>
    },
    {
      key: 'role',
      header: 'Role',
      render: (m) => <Badge label={ROLE_LABELS[m.role]} variant="neutral" />
    },
    {
      key: 'dateExpires',
      header: 'Expires',
      render: (m) => (
        <span className="text-text-muted">
          {m.dateExpires ? formatRelativeTime(m.dateExpires) : '-'}
        </span>
      )
    },
    ...(canManage
      ? [
          {
            key: 'actions',
            header: '',
            render: (m: TeamMember) => (
              <button
                onClick={() => setInviteToRevoke(m)}
                className="text-xs text-danger hover:underline"
              >
                Revoke
              </button>
            )
          }
        ]
      : [])
  ];

  return (
    <>
      <PageHeader
        title="Members"
        actions={
          canManage ? (
            <PageHeaderButton onClick={() => setInviteOpen(true)}>
              <UserPlus size={13} /> Invite member
            </PageHeaderButton>
          ) : undefined
        }
      />
      <PageBody className="gap-8">
        {membersQuery.isPending ? (
          <TableSkeleton columns={3} />
        ) : (
          <Table
            columns={memberColumns}
            rows={activeMembers}
            rowKey={(m) => m.id}
          />
        )}

        {!membersQuery.isPending && pendingInvites.length > 0 && (
          <div className="flex flex-col gap-4">
            <SectionHeader title="Pending invitations" />
            <Table
              columns={inviteColumns}
              rows={pendingInvites}
              rowKey={(m) => m.id}
            />
          </div>
        )}

        {memberToRemove && (
          <DeleteModal
            title="Remove member"
            description={
              <>
                <span className="font-medium text-text-primary">
                  {memberToRemove.firstName} {memberToRemove.lastName}
                </span>{' '}
                will lose access to this team immediately.
              </>
            }
            confirmText={`${memberToRemove.firstName ?? ''} ${memberToRemove.lastName ?? ''}`.trim()}
            actionLabel="Remove member"
            onConfirm={confirmRemoveMember}
            onClose={() => setMemberToRemove(null)}
          />
        )}

        {inviteToRevoke && (
          <DeleteModal
            title="Revoke invitation"
            description={
              <>
                The invitation sent to{' '}
                <span className="font-medium text-text-primary">
                  {inviteToRevoke.email}
                </span>{' '}
                will be cancelled.
              </>
            }
            confirmText={inviteToRevoke.email}
            actionLabel="Revoke invitation"
            onConfirm={confirmRevokeInvitation}
            onClose={() => setInviteToRevoke(null)}
          />
        )}

        <Modal
          open={!!memberToTransfer}
          onClose={() => {
            if (!transferring) {
              setMemberToTransfer(null);
              setTransferError('');
            }
          }}
          title="Transfer ownership"
          description={
            <>
              You're about to make{' '}
              <span className="font-medium text-text-primary">
                {memberToTransfer?.firstName} {memberToTransfer?.lastName}
              </span>{' '}
              the owner of this team. You will be demoted to Admin. This cannot
              be undone.
            </>
          }
          footer={
            <>
              <Button
                variant="secondary"
                onClick={() => {
                  setMemberToTransfer(null);
                  setTransferError('');
                }}
                disabled={transferring}
              >
                Cancel
              </Button>
              <Button
                variant="primary"
                onClick={confirmTransferOwnership}
                loading={transferring}
              >
                Transfer ownership
              </Button>
            </>
          }
        >
          {transferError && (
            <p className="text-sm text-danger">{transferError}</p>
          )}
        </Modal>

        <Modal
          open={inviteOpen}
          onClose={closeModal}
          title="Invite member"
          footer={
            <>
              <Button variant="secondary" type="button" onClick={closeModal}>
                Cancel
              </Button>
              <Button
                variant="primary"
                type="submit"
                form="invite-form"
                loading={inviting}
              >
                Send invite
              </Button>
            </>
          }
        >
          <form
            id="invite-form"
            noValidate
            onSubmit={handleInvite}
            className="flex flex-col gap-4"
          >
            <FormField
              id="invite-email"
              label="Email address"
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="colleague@example.com"
              required
            />
            <SelectField
              id="invite-role"
              label="Role"
              value={role}
              onChange={(e) => setRole(e.target.value as TeamMemberRole)}
            >
              <option value="member">Member</option>
              <option value="developer">Developer</option>
              <option value="admin">Admin</option>
            </SelectField>
            {error && <p className="text-sm text-danger">{error}</p>}
          </form>
        </Modal>
      </PageBody>
    </>
  );
}
