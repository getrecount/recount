/* eslint-disable react-refresh/only-export-components */
import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState
} from 'react';
import { useAuth, useSignOut, useUser } from '@/auth';
import { useQuery, useQueryClient } from '@tanstack/react-query';

import Button from '@/components/Button';
import { useNavigate, useParams, useRouterState } from '@tanstack/react-router';

import CreateTeamModal from '@/components/CreateTeamModal';
import { getTeams, getTeamMembers } from '@/api/teams';
import { getMyInvitations } from '@/api/invitations';
import { getMyProjectMemberships } from '@/api/projectMembers';
import { queryKeys } from '@/api/queryKeys';
import { getPortalTeamSlug } from '@/config';
import { roleForEmails } from '@/utils/teamRole';
import type { Team } from '@/types/team';
import type { TeamMemberRole } from '@/types/member';
import type { PendingInvitation } from '@/types/invitation';
import type { ProjectMembership } from '@/types/projectMember';

const STORAGE_KEY = 'recount_team_slug';

type TeamContextValue = {
  teams: Team[];
  activeTeam: Team | null;
  setActiveTeam: (team: Team) => void;
  openCreateTeam: () => void;
  refetchTeams: () => Promise<void>;
  myRole: TeamMemberRole | null;
  myRoleLoading: boolean;
  loading: boolean;
  invitations: PendingInvitation[];
  portalProjects: ProjectMembership[];
  portalProjectsLoading: boolean;
};

const TeamContext = createContext<TeamContextValue | null>(null);

export function useTeam(): TeamContextValue {
  const ctx = useContext(TeamContext);
  if (!ctx) {
    throw new Error('useTeam must be used within TeamProvider');
  }
  return ctx;
}

// From the :teamId param, or on a portal domain, the hostname.
export function useResolvedTeamId(): string | undefined {
  const { teamId } = useParams({ strict: false });
  return teamId ?? getPortalTeamSlug();
}

// True on a portal domain, including for team members previewing it.
export function useIsPortalContext(): boolean {
  return !!getPortalTeamSlug();
}

export function TeamProvider({ children }: { children: React.ReactNode }) {
  const { getToken } = useAuth();
  const { user } = useUser();
  const signOut = useSignOut();
  const navigate = useNavigate();
  const location = useRouterState({ select: (s) => s.location });
  const queryClient = useQueryClient();

  const initialPathnameRef = useRef(location.pathname);
  const initialNavigatedRef = useRef(false);
  const [activeTeamSlug, setActiveTeamSlug] = useState<string | null>(() =>
    localStorage.getItem(STORAGE_KEY)
  );
  const [createModalOpen, setCreateModalOpen] = useState(false);

  const teamsQuery = useQuery({
    queryKey: queryKeys.teams(),
    queryFn: async ({ signal }) => {
      const token = await getToken();
      if (!token) {
        throw new Error('Not authenticated');
      }
      return getTeams(token, signal);
    }
  });

  const invitationsQuery = useQuery({
    queryKey: queryKeys.myInvitations(),
    queryFn: async ({ signal }) => {
      const token = await getToken();
      if (!token) {
        throw new Error('Not authenticated');
      }
      return getMyInvitations(token, signal);
    },
    enabled: teamsQuery.data?.length === 0
  });

  const portalProjectsQuery = useQuery({
    queryKey: queryKeys.myProjectMemberships(),
    queryFn: async ({ signal }) => {
      const token = await getToken();
      if (!token) {
        throw new Error('Not authenticated');
      }
      return getMyProjectMemberships(token, signal);
    }
  });

  const teams = useMemo(() => teamsQuery.data ?? [], [teamsQuery.data]);

  // A link into another team, such as from an email, switches to it.
  const urlTeamSlug = getPortalTeamSlug()
    ? undefined
    : teams.find((t) => t.slug === location.pathname.split('/')[1])?.slug;
  if (urlTeamSlug && urlTeamSlug !== activeTeamSlug) {
    setActiveTeamSlug(urlTeamSlug);
  }

  const activeTeam = useMemo((): Team | null => {
    if (teams.length === 0) {
      return null;
    }
    return (
      (activeTeamSlug ? teams.find((t) => t.slug === activeTeamSlug) : null) ??
      teams[0]
    );
  }, [teams, activeTeamSlug]);

  useEffect(() => {
    if (!activeTeam) {
      return;
    }
    localStorage.setItem(STORAGE_KEY, activeTeam.slug);
    if (initialNavigatedRef.current) {
      return;
    }
    initialNavigatedRef.current = true;
    if (
      initialPathnameRef.current === '/' ||
      initialPathnameRef.current === ''
    ) {
      navigate({ to: '/$teamId', params: { teamId: activeTeam.slug } });
    }
  }, [activeTeam, navigate]);

  const membersQuery = useQuery({
    queryKey: queryKeys.teamMembers(activeTeam?.slug ?? ''),
    queryFn: async ({ signal }) => {
      const token = await getToken();
      if (!token) {
        throw new Error('Not authenticated');
      }
      return getTeamMembers(token, activeTeam!.slug, signal);
    },
    enabled: !!activeTeam
  });

  const myRole = useMemo(() => {
    if (!membersQuery.data || !user) {
      return null;
    }
    return roleForEmails(membersQuery.data, user.emails);
  }, [membersQuery.data, user]);

  const loading = teamsQuery.isPending;
  const myRoleLoading =
    loading || (!!activeTeam && (membersQuery.isPending || !user));

  const refetchTeams = async () => {
    await queryClient.invalidateQueries({ queryKey: queryKeys.teams() });
  };

  const setActiveTeam = (team: Team) => {
    setActiveTeamSlug(team.slug);
    localStorage.setItem(STORAGE_KEY, team.slug);
    navigate({ to: '/$teamId', params: { teamId: team.slug } });
  };

  const handleTeamReady = (team: Team) => {
    queryClient.setQueryData(queryKeys.teams(), (prev: Team[] | undefined) => {
      if (!prev) {
        return [team];
      }
      if (prev.find((t) => t.id === team.id)) {
        return prev;
      }
      return [...prev, team];
    });
    setActiveTeamSlug(team.slug);
    localStorage.setItem(STORAGE_KEY, team.slug);
    setCreateModalOpen(false);
    navigate({ to: '/$teamId', params: { teamId: team.slug } });
  };

  if (teamsQuery.isError) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-bg-base px-6">
        <div className="w-full max-w-sm rounded-surface border border-border bg-bg-elevated p-8 text-center">
          <p className="mb-2 text-base font-semibold text-text-primary">
            Something went wrong
          </p>
          <p className="mb-6 text-sm text-text-muted">
            We couldn't load your data. Try refreshing, or sign out and back in.
          </p>
          <div className="flex gap-3">
            <Button
              variant="secondary"
              className="flex-1"
              onClick={() => window.location.reload()}
            >
              Retry
            </Button>
            <Button
              variant="secondary"
              className="flex-1"
              onClick={() => signOut()}
            >
              Sign out
            </Button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <TeamContext.Provider
      value={{
        teams,
        activeTeam,
        setActiveTeam,
        openCreateTeam: () => setCreateModalOpen(true),
        refetchTeams,
        myRole,
        myRoleLoading,
        loading,
        invitations: invitationsQuery.data ?? [],
        portalProjects: portalProjectsQuery.data ?? [],
        portalProjectsLoading: portalProjectsQuery.isPending
      }}
    >
      {children}
      <CreateTeamModal
        open={createModalOpen}
        onClose={() => setCreateModalOpen(false)}
        onCreated={handleTeamReady}
      />
    </TeamContext.Provider>
  );
}
