import { useEffect, useState } from 'react';
import { useParams } from '@tanstack/react-router';

import { Wordmark } from '@/components/Logo';
import { getProjectInvitationByToken } from '@/api/projectMembers';

// Legacy invitation link on the app domain. Forwards to the portal without
// signing in here, since a sign-in wouldn't carry over to another host.
export default function ProjectInviteAcceptPage() {
  const { token } = useParams({ strict: false }) as { token: string };
  const [failed, setFailed] = useState<'notFound' | 'error' | null>(null);

  useEffect(() => {
    getProjectInvitationByToken(token).then(
      (invite) => {
        if (invite) {
          window.location.replace(invite.inviteUrl);
        } else {
          setFailed('notFound');
        }
      },
      () => setFailed('error')
    );
  }, [token]);

  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-bg-base px-6">
      <div className="mb-8">
        <Wordmark />
      </div>

      <div className="w-full max-w-sm rounded-surface border border-border bg-bg-elevated p-8">
        {failed ? (
          <>
            <h1 className="mb-2 text-center text-base font-semibold text-text-primary">
              {failed === 'notFound'
                ? 'Invitation not found'
                : 'Something went wrong'}
            </h1>
            <p className="text-center text-sm text-text-muted">
              {failed === 'notFound'
                ? 'This invitation may have expired or already been used.'
                : "This invitation couldn't be loaded. Refresh the page to try again."}
            </p>
          </>
        ) : (
          <p className="text-center text-sm text-text-muted">Loading…</p>
        )}
      </div>
    </div>
  );
}
