import { useEffect } from 'react';
import { useQuery } from '@tanstack/react-query';

import { useForcedTheme } from '@/contexts/ThemeContext';
import PortalBrandMark from '@/components/PortalBrandMark';
import { Wordmark } from '@/components/Logo';
import PoweredByRecount from '@/components/portal/PoweredByRecount';
import { buildPortalBrandingStyle } from '@/contexts/PortalBrandingContext';
import { usePortalTypeface } from '@/hooks/usePortalTypeface';
import { getPublicPortalBranding } from '@/api/projects';
import { getPortalTeamSlug } from '@/config';

// Pre-sign-in portal pages (sign-in, invitations), branded from the public
// branding endpoint. Plain Recount look without a portal.
export default function PortalBrandShell({
  portalSlug,
  pageName,
  children
}: {
  portalSlug: string | undefined;
  // "Sign in | Acme"
  pageName: string;
  children: (look: { accent: string | null | undefined }) => React.ReactNode;
}) {
  usePortalTypeface(!!portalSlug);
  const teamSlug = getPortalTeamSlug();

  const brandingQuery = useQuery({
    queryKey: ['publicPortalBranding', teamSlug, portalSlug],
    queryFn: ({ signal }) =>
      getPublicPortalBranding(teamSlug!, portalSlug!, signal),
    enabled: !!teamSlug && !!portalSlug
  });

  const branding = brandingQuery.data ?? null;
  const { brandMode, style } = buildPortalBrandingStyle(branding);
  // Without a portal, light, as ThemeProvider gives every portal-host page.
  useForcedTheme(portalSlug ? brandMode : null);
  // Blank until branding loads, as index.html starts it.
  const portalTitle = branding?.title ?? null;
  const onPortal = !!portalSlug;
  useEffect(() => {
    document.title = onPortal
      ? portalTitle
        ? `${pageName} | ${portalTitle}`
        : pageName
      : `${pageName} | Recount`;
  }, [onPortal, portalTitle, pageName]);
  const theme = brandMode;

  // Render nothing until branding loads, to avoid a flash of Recount's look.
  // isLoading, not isPending: a disabled query is pending forever.
  if (brandingQuery.isLoading) {
    return <div className="min-h-screen bg-bg-base" />;
  }

  return (
    <div
      className={`${portalSlug ? 'portal-type' : ''} relative isolate flex min-h-screen flex-col items-center surface-brand px-4 ${theme}`}
      style={style}
    >
      <main className="flex w-full flex-1 flex-col items-center justify-center gap-10 py-12">
        {branding?.title ? (
          <PortalBrandMark
            logo={branding.logo}
            title={branding.title}
            accent={branding.accent}
            size="lg"
          />
        ) : (
          <Wordmark theme={theme} />
        )}
        {children({ accent: branding?.accent })}
      </main>
      {branding?.title && (
        <footer className="pb-8 text-xs text-text-muted">
          <PoweredByRecount />
        </footer>
      )}
    </div>
  );
}
