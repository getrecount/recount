import { useEffect } from 'react';
import { useAuth } from '@/auth';
import { useNavigate, useParams, Outlet } from '@tanstack/react-router';
import { useQuery } from '@tanstack/react-query';

import { ApiError } from '@/api/client';
import { getProject } from '@/api/projects';
import { queryKeys } from '@/api/queryKeys';
import { useSetProjectName } from '@/contexts/SidebarNavContext';
import { useResolvedTeamId } from '@/contexts/TeamContext';
import { useRouteSlugs } from '@/contexts/PortalBrandingContext';
import { RECOUNT_URL } from '@/config';

export default function ProjectPage() {
  const { teamId: routeTeamId } = useParams({ strict: false });
  const { projectSlug, portalSlug } = useRouteSlugs();
  const teamId = useResolvedTeamId();
  const { getToken } = useAuth();
  const navigate = useNavigate();
  const setProjectName = useSetProjectName();

  const projectQuery = useQuery({
    queryKey: queryKeys.project(teamId!, projectSlug!, portalSlug),
    queryFn: async ({ signal }) => {
      const token = await getToken();
      if (!token) {
        throw new Error('Not authenticated');
      }
      return getProject(token, teamId!, projectSlug!, signal, portalSlug);
    },
    enabled: !!teamId && !!projectSlug
  });

  useEffect(() => {
    if (projectQuery.data) {
      setProjectName(projectQuery.data.name);
    }
    return () => setProjectName(null);
  }, [projectQuery.data, setProjectName]);

  useEffect(() => {
    if (
      projectQuery.error instanceof ApiError &&
      projectQuery.error.status === 404
    ) {
      // Only the app tree has /$teamId; a portal has no team page to go to.
      if (routeTeamId) {
        navigate({
          to: '/$teamId',
          params: { teamId: routeTeamId },
          replace: true
        });
      } else {
        window.location.href = RECOUNT_URL;
      }
    }
  }, [projectQuery.error, navigate, routeTeamId]);

  // No wrapper: a scrolling one would scroll sideways where rows' hover
  // highlights bleed past the column.
  return <Outlet />;
}
