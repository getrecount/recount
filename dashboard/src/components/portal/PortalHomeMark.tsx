import { useParams } from '@tanstack/react-router';

import PortalBrandMark from '@/components/PortalBrandMark';
import PortalLink from '@/components/portal/PortalLink';
import { usePortalBranding } from '@/contexts/PortalBrandingContext';
import { useProjectName } from '@/contexts/SidebarNavContext';

export default function PortalHomeMark({
  onNavigate
}: {
  onNavigate?: () => void;
}) {
  const branding = usePortalBranding();
  const projectName = useProjectName();
  const { portalSlug } = useParams({ strict: false }) as {
    portalSlug?: string;
  };
  const title = branding?.title ?? projectName;
  const mark = (
    <PortalBrandMark
      logo={branding?.logo}
      title={title}
      accent={branding?.accent}
    />
  );
  if (!portalSlug) {
    return mark;
  }
  return (
    <PortalLink
      to={`/${portalSlug}`}
      aria-label={title ? `${title} home` : 'Home'}
      className="min-w-0 rounded-control focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-accent"
      onClick={onNavigate}
    >
      {mark}
    </PortalLink>
  );
}
