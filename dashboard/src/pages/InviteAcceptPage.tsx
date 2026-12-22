import { useEffect, useState } from 'react';
import { useAuth } from '@/auth';
import { useParams, useNavigate } from '@tanstack/react-router';

import Button from '@/components/Button';
import { Wordmark } from '@/components/Logo';
import {
  getInvitationByToken,
  acceptInvitation,
  declineInvitation
} from '@/api/invitations';
import { ApiError } from '@/api/client';

const ROLE_LABELS: Record<string, string> = {
  owner: 'Owner',
  admin: 'Admin',
  developer: 'Developer',
  member: 'Member'
};

type InviteDetails = {
  id: string;
  email: string;
  role: string;
  token: string;
  dateExpires: string;
  teamName: string;
  teamSlug: string;
  inviterName: string;
};

export default function InviteAcceptPage() {
  const { token } = useParams({ strict: false }) as { token: string };
  const { getToken } = useAuth();
  const navigate = useNavigate();

  const [invite, setInvite] = useState<InviteDetails | null>(null);
  const [notFound, setNotFound] = useState(false);
  const [accepting, setAccepting] = useState(false);
  const [declining, setDeclining] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    getInvitationByToken(token).then((data) => {
      if (!data) {
        setNotFound(true);
      } else {
        setInvite(data);
      }
    });
  }, [token]);

  async function handleAccept() {
    if (!invite) {
      return;
    }
    setError('');
    setAccepting(true);
    try {
      const authToken = await getToken();
      if (!authToken) {
        return;
      }
      await acceptInvitation(authToken, invite.token);
      window.location.href = `/${invite.teamSlug}`;
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : 'Failed to accept invitation. Please try again.'
      );
      setAccepting(false);
    }
  }

  async function handleDecline() {
    if (!invite) {
      return;
    }
    setError('');
    setDeclining(true);
    try {
      const authToken = await getToken();
      if (!authToken) {
        return;
      }
      await declineInvitation(authToken, invite.token);
      navigate({ to: '/' });
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : 'Failed to decline invitation. Please try again.'
      );
      setDeclining(false);
    }
  }

  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-bg-base px-6">
      <div className="mb-8">
        <Wordmark />
      </div>

      <div className="w-full max-w-sm rounded-surface border border-border bg-bg-elevated p-8">
        {notFound && (
          <>
            <h1 className="mb-2 text-center text-base font-semibold text-text-primary">
              Invitation not found
            </h1>
            <p className="text-center text-sm text-text-muted">
              This invitation may have expired or already been used.
            </p>
          </>
        )}

        {!notFound && !invite && (
          <p className="text-center text-sm text-text-muted">Loading…</p>
        )}

        {invite && (
          <>
            <h1 className="mb-1 text-center text-base font-semibold text-text-primary">
              You've been invited
            </h1>
            <p className="mb-6 text-center text-sm text-text-muted">
              {invite.inviterName} invited you to join{' '}
              <span className="font-medium text-text-primary">
                {invite.teamName}
              </span>{' '}
              as {ROLE_LABELS[invite.role] ?? invite.role}.
            </p>

            {error && (
              <p className="mb-4 text-center text-xs text-danger">{error}</p>
            )}

            <div className="flex gap-3">
              <Button
                variant="secondary"
                className="flex-1"
                onClick={handleDecline}
                loading={declining}
                disabled={accepting}
              >
                Decline
              </Button>
              <Button
                className="flex-1"
                onClick={handleAccept}
                loading={accepting}
                disabled={declining}
              >
                Accept
              </Button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
