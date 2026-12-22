import { useState } from 'react';
import { useAuth } from '@/auth';
import { FolderOpen, Users } from 'lucide-react';

import Button from '@/components/Button';
import { acceptInvitation } from '@/api/invitations';
import { ApiError } from '@/api/client';
import { useTeam } from '@/contexts/TeamContext';

const ROLE_LABELS: Record<string, string> = {
  owner: 'Owner',
  admin: 'Admin',
  developer: 'Developer',
  member: 'Member'
};

export default function NoTeamsPage() {
  const { getToken } = useAuth();
  const { invitations, openCreateTeam } = useTeam();
  const [accepting, setAccepting] = useState<string | null>(null);
  const [acceptError, setAcceptError] = useState('');

  async function handleAccept(token: string, id: string) {
    setAcceptError('');
    setAccepting(id);
    try {
      const authToken = await getToken();
      if (!authToken) {
        return;
      }
      await acceptInvitation(authToken, token);
      window.location.reload();
    } catch (err) {
      setAcceptError(
        err instanceof ApiError
          ? err.message
          : 'Failed to accept invitation. Please try again.'
      );
      setAccepting(null);
    }
  }

  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-bg-base px-8">
      <div className="w-full max-w-xl">
        <div className="mb-8 text-center">
          <h1 className="mb-2 text-2xl font-semibold text-text-primary">
            Welcome to Recount
          </h1>
          <p className="text-sm text-text-muted">
            Get started by creating a team or accepting an invitation.
          </p>
        </div>

        {invitations.length > 0 && (
          <div className="mb-6 rounded-surface border border-border bg-bg-elevated p-4">
            <p className="mb-3 text-xs font-medium text-text-muted">
              Pending invitations
            </p>
            <div className="flex flex-col gap-2">
              {invitations.map((invite) => (
                <div
                  key={invite.id}
                  className="flex items-center justify-between gap-3"
                >
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium text-text-primary">
                      {invite.team.name}
                    </p>
                    <p className="text-xs text-text-muted">
                      {ROLE_LABELS[invite.role] ?? invite.role}
                    </p>
                  </div>
                  <Button
                    loading={accepting === invite.id}
                    disabled={!!accepting && accepting !== invite.id}
                    onClick={() => handleAccept(invite.token, invite.id)}
                  >
                    Accept
                  </Button>
                </div>
              ))}
              {acceptError && (
                <p className="text-xs text-danger">{acceptError}</p>
              )}
            </div>
          </div>
        )}

        <div className="grid grid-cols-2 gap-4">
          <div className="flex flex-col rounded-surface border border-border bg-bg-elevated p-6">
            <div className="mb-4 flex size-12 items-center justify-center rounded-surface bg-bg-surface">
              <FolderOpen size={22} className="text-text-secondary" />
            </div>
            <p className="mb-1.5 font-semibold text-text-primary">
              Have an invite?
            </p>
            <p className="text-sm text-text-muted">
              Accept a team or project invitation via the link sent to your
              email.
            </p>
          </div>

          <div className="flex flex-col rounded-surface border border-border bg-bg-elevated p-6">
            <div className="mb-4 flex size-12 items-center justify-center rounded-surface bg-bg-surface">
              <Users size={22} className="text-text-secondary" />
            </div>
            <p className="mb-1.5 font-semibold text-text-primary">
              Create a team
            </p>
            <p className="mb-5 text-sm text-text-muted">
              Set up a new workspace and invite your colleagues.
            </p>
            <Button className="mt-auto" onClick={openCreateTeam}>
              Create team
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}
