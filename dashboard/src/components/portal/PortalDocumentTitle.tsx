import { useEffect } from 'react';
import { useRouterState } from '@tanstack/react-router';

import {
  usePortalAccessStatus,
  usePortalBranding
} from '@/contexts/PortalBrandingContext';
import {
  useCurrentPageName,
  useProjectName
} from '@/contexts/SidebarNavContext';
import { portalPageLabel } from '@/utils/portalPageLabel';

// "Traces | Acme Energy": the branded title, else the project's name. Blank
// until known (index.html starts portal hosts blank too).
export default function PortalDocumentTitle() {
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const branding = usePortalBranding();
  const projectName = useProjectName();
  const pageName = useCurrentPageName();
  // RouteNotFoundPage names the tab itself. A portal that exists but can't
  // load (e.g. the team lost portals) is unavailable, not "not found".
  const { isNotFound, unavailableMessage } = usePortalAccessStatus();
  const isUnavailable = !!unavailableMessage;
  const portalName = branding?.title ?? projectName;
  const page = pageName ?? portalPageLabel(pathname);

  useEffect(() => {
    if (isNotFound) {
      return;
    }
    document.title = isUnavailable
      ? 'Portal unavailable'
      : [page, portalName].filter(Boolean).join(' | ');
  }, [page, portalName, isNotFound, isUnavailable]);

  return null;
}
