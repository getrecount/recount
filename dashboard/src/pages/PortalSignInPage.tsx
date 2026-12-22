import { useEffect, useState } from 'react';

import { useAuth } from '@/auth';
import SignInForm from '@/auth/SignInForm';
import { signInRedirectTarget } from '@/auth/session';
import PortalBrandShell from '@/components/portal/PortalBrandShell';
import { readPortalSignInContext } from '@/config';

// Pre-auth, so branding comes from the public endpoint. Falls back to the
// plain Recount look when there's no portal to go on.
export default function PortalSignInPage() {
  // The portal the guard saved, else the first segment of the return path
  // (unless it's '-').
  const [portalSlug] = useState(() => {
    const first = signInRedirectTarget().split(/[/?#]/)[1];
    return (
      readPortalSignInContext()?.portalSlug ||
      (first && first !== '-' ? first : undefined)
    );
  });
  const portalHome = portalSlug ? `/${portalSlug}` : undefined;

  // A full load, back to where they were or the portal; never the domain
  // root, which has no page of its own.
  function goOn() {
    const target = signInRedirectTarget();
    window.location.replace(target !== '/' ? target : (portalHome ?? '/'));
  }

  const { isLoaded, isSignedIn } = useAuth();
  useEffect(() => {
    if (isSignedIn) {
      goOn();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- goOn only reads the URL
  }, [isSignedIn]);

  return (
    <PortalBrandShell portalSlug={portalSlug} pageName="Sign in">
      {({ accent }) =>
        isLoaded &&
        !isSignedIn && (
          <SignInForm
            onSignedIn={goOn}
            portalSlug={portalSlug}
            title="Sign in"
            buttonVariant={accent ? 'accent' : 'primary'}
          />
        )
      }
    </PortalBrandShell>
  );
}
