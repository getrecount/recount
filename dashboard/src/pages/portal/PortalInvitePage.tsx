import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useParams } from '@tanstack/react-router';

import { useAuth, useSignOut, useUser } from '@/auth';
import { signInUrl } from '@/auth/session';
import Button from '@/components/Button';
import ErrorMessage from '@/components/ErrorMessage';
import PortalBrandShell from '@/components/portal/PortalBrandShell';
import { ApiError } from '@/api/client';
import { queryKeys } from '@/api/queryKeys';
import {
  acceptProjectInvitation,
  declineProjectInvitation,
  getMyProjectMemberships,
  getProjectInvitationByToken
} from '@/api/projectMembers';
import { getPortalTeamSlug, savePortalSignInContext } from '@/config';

// On the portal's own host, so the session is the portal's (another site
// has its own). The invitation is looked up before sign-in: the portal only
// sends codes to addresses with access, so a dead invitation's code never comes.
export default function PortalInvitePage() {
  const { portalSlug, token } = useParams({ strict: false }) as {
    portalSlug: string;
    token: string;
  };
  const { isLoaded, isSignedIn, getToken } = useAuth();
  const { user } = useUser();
  const signOut = useSignOut();

  const inviteQuery = useQuery({
    queryKey: ['projectInvitation', token],
    queryFn: () => getProjectInvitationByToken(token),
    retry: false
  });
  const invite = inviteQuery.data;

  // Set if the link's host or portal has changed since it was sent. Compared
  // as parsed URLs so a spelling difference can't cause a redirect loop.
  const movedTo = invite && !isHere(invite.inviteUrl) ? invite.inviteUrl : null;
  useEffect(() => {
    if (movedTo) {
      window.location.replace(movedTo);
    }
  }, [movedTo]);

  const needsSignIn = isLoaded && !isSignedIn && !!invite && !movedTo;
  useEffect(() => {
    if (needsSignIn) {
      savePortalSignInContext({ portalSlug });
      window.location.replace(signInUrl(window.location.pathname));
    }
  }, [needsSignIn, portalSlug]);

  // Gone, most likely already accepted: send members on to the portal.
  const membershipsQuery = useQuery({
    queryKey: queryKeys.myProjectMemberships(),
    queryFn: async ({ signal }) => {
      const authToken = await getToken();
      if (!authToken) {
        throw new Error('Not authenticated');
      }
      return getMyProjectMemberships(authToken, signal);
    },
    enabled: invite === null && isSignedIn
  });
  const alreadyIn =
    invite === null &&
    !!membershipsQuery.data?.some(
      (m) => m.teamSlug === getPortalTeamSlug() && m.portalSlug === portalSlug
    );
  useEffect(() => {
    if (alreadyIn) {
      window.location.replace(`/${portalSlug}`);
    }
  }, [alreadyIn, portalSlug]);

  const [accepting, setAccepting] = useState(false);
  const [declining, setDeclining] = useState(false);
  const [declined, setDeclined] = useState(false);
  const [error, setError] = useState('');

  async function handleAccept() {
    setError('');
    setAccepting(true);
    try {
      const authToken = await getToken();
      if (!authToken) {
        return;
      }
      const { portalUrl } = await acceptProjectInvitation(authToken, token);
      window.location.href = portalUrl;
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
    setError('');
    setDeclining(true);
    try {
      const authToken = await getToken();
      if (!authToken) {
        return;
      }
      await declineProjectInvitation(authToken, token);
      setDeclined(true);
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : 'Failed to decline invitation. Please try again.'
      );
    } finally {
      setDeclining(false);
    }
  }

  // The invitation is for its own address only.
  const otherAddress =
    !!invite &&
    !!user?.email &&
    user.email.toLowerCase() !== invite.email.toLowerCase();

  function signInAsInvited() {
    void signOut({
      redirectUrl: signInUrl(window.location.pathname)
    }).catch(() => setError("Couldn't sign you out. Please try again."));
  }

  const loading =
    inviteQuery.isPending ||
    !isLoaded ||
    !!movedTo ||
    needsSignIn ||
    (invite === null &&
      isSignedIn &&
      (membershipsQuery.isPending || alreadyIn));

  const accentVariant = (accent: string | null | undefined) =>
    accent ? 'accent' : 'primary';

  return (
    <PortalBrandShell portalSlug={portalSlug} pageName="Invitation">
      {({ accent }) =>
        !loading && (
          <div className="auth-card w-full max-w-sm p-8">
            {inviteQuery.isError ? (
              <Heading
                title="Something went wrong"
                description="This invitation couldn't be loaded. Refresh the page to try again."
              />
            ) : declined ? (
              <Heading
                title="Invitation declined"
                description="You won't be added to this portal. You can close this page."
              />
            ) : !invite ? (
              <>
                <Heading
                  title="Invitation not found"
                  description={
                    isSignedIn
                      ? 'This invitation may have expired or already been used. Ask whoever invited you to send a new one.'
                      : "This invitation may have expired or already been used. Ask whoever invited you to send a new one, or if you've accepted it already, sign in."
                  }
                />
                {!isSignedIn && (
                  <Button
                    className="w-full"
                    variant={accentVariant(accent)}
                    onClick={() => window.location.assign(`/${portalSlug}`)}
                  >
                    Sign in
                  </Button>
                )}
              </>
            ) : otherAddress ? (
              <>
                <Heading
                  title={`You've been invited to ${invite.portalName}`}
                  description={
                    <>
                      This invitation is for{' '}
                      <span className="font-medium text-text-primary">
                        {invite.email}
                      </span>
                      , but you're signed in as{' '}
                      <span className="font-medium text-text-primary">
                        {user!.email}
                      </span>
                      .
                    </>
                  }
                />
                {error && (
                  <div className="mb-4">
                    <ErrorMessage message={error} />
                  </div>
                )}
                <Button
                  className="w-full"
                  variant={accentVariant(accent)}
                  onClick={signInAsInvited}
                >
                  Sign in as {invite.email}
                </Button>
              </>
            ) : (
              <>
                <Heading
                  title={`You've been invited to ${invite.portalName}`}
                  description={
                    invite.portalDescription ?? (
                      <>
                        {invite.inviterName} invited you to the{' '}
                        <span className="font-medium text-text-primary">
                          {invite.portalName}
                        </span>{' '}
                        portal.
                      </>
                    )
                  }
                />
                {error && (
                  <div className="mb-4">
                    <ErrorMessage message={error} />
                  </div>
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
                    variant={accentVariant(accent)}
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
        )
      }
    </PortalBrandShell>
  );
}

function isHere(url: string): boolean {
  const there = new URL(url);
  return (
    there.origin === window.location.origin &&
    there.pathname === window.location.pathname
  );
}

function Heading({
  title,
  description
}: {
  title: string;
  description: React.ReactNode;
}) {
  return (
    <>
      <h1 className="text-xl font-semibold tracking-tight text-text-primary">
        {title}
      </h1>
      <p className="mb-6 mt-1.5 text-sm leading-relaxed text-text-secondary">
        {description}
      </p>
    </>
  );
}
