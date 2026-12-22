import { useEffect } from 'react';
import { Outlet, useNavigate, useParams } from '@tanstack/react-router';

import { useTeam } from '@/contexts/TeamContext';

export default function TeamLayout() {
  const { teamId } = useParams({ strict: false });
  const { teams } = useTeam();
  const navigate = useNavigate();

  useEffect(() => {
    if (teams.length > 0 && !teams.find((t) => t.slug === teamId)) {
      navigate({
        to: '/$teamId',
        params: { teamId: teams[0].slug },
        replace: true
      });
    }
  }, [teamId, teams, navigate]);

  return <Outlet />;
}
