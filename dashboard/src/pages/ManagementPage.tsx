import { Fragment, useEffect, useState } from 'react';
import { useAuth } from '@/auth';
import { useNavigate, useParams } from '@tanstack/react-router';
import { useQueryClient } from '@tanstack/react-query';
import { Trash2 } from 'lucide-react';

import Button from '@/components/Button';
import DeleteModal from '@/components/DeleteModal';
import FormField, { ReadOnlyField } from '@/components/FormField';
import SettingsSection, {
  SettingsSectionSkeleton,
  SettingsSections
} from '@/components/SettingsSection';
import PageHeader, { PageBody } from '@/components/PageHeader';
import { useMinLoadingTime } from '@/components/Skeleton';
import { updateTeam, deleteTeam } from '@/api/teams';
import { ApiError } from '@/api/client';
import { queryKeys } from '@/api/queryKeys';
import { useTeam } from '@/contexts/TeamContext';
import { getPlugins } from '@/plugins';
import type { Team } from '@/types/team';

function DeletionNotices({ team }: { team: Team }) {
  return getPlugins().map((plugin) => {
    const Notice = plugin.teamDeletionNotice;
    return Notice ? (
      <Fragment key={plugin.name}>
        {' '}
        <Notice team={team} />
      </Fragment>
    ) : null;
  });
}

function ManagementPageContent() {
  const { getToken } = useAuth();
  const { teamId } = useParams({ strict: false });
  const {
    activeTeam,
    teams,
    setActiveTeam,
    refetchTeams,
    myRole,
    myRoleLoading
  } = useTeam();
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const [name, setName] = useState(activeTeam?.name ?? '');
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);

  useEffect(() => {
    if (!myRoleLoading && myRole !== 'owner' && myRole !== 'admin') {
      navigate({ to: '/$teamId', params: { teamId: teamId! }, replace: true });
    }
  }, [myRole, myRoleLoading, navigate, teamId]);

  const [syncedTeam, setSyncedTeam] = useState(activeTeam);
  if (activeTeam !== syncedTeam) {
    setSyncedTeam(activeTeam);
    if (activeTeam) {
      setName(activeTeam.name);
    }
  }

  const showSkeleton = useMinLoadingTime(myRoleLoading);

  async function handleSaveName(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setSaveError(null);
    setSaved(false);
    try {
      const token = await getToken();
      if (!token) {
        return;
      }
      const updated = await updateTeam(token, activeTeam!.slug, name);
      queryClient.setQueryData(queryKeys.teams(), (prev: Team[] | undefined) =>
        prev?.map((t) => (t.id === updated.id ? updated : t))
      );
      setSaved(true);
    } catch (err) {
      setSaveError(
        err instanceof ApiError
          ? err.message
          : 'Failed to save. Please try again.'
      );
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete() {
    const token = await getToken();
    if (!token) {
      return;
    }
    await deleteTeam(token, activeTeam!.slug);
    const remaining = teams.filter((t) => t.id !== activeTeam!.id);
    await refetchTeams();
    if (remaining.length > 0) {
      setActiveTeam(remaining[0]);
    } else {
      navigate({ to: '/' });
    }
  }

  if (!activeTeam) {
    return null;
  }

  if (showSkeleton) {
    return (
      <SettingsSections>
        <SettingsSectionSkeleton height="h-48" />
        <SettingsSectionSkeleton height="h-72" />
      </SettingsSections>
    );
  }

  const dirty = name.trim() !== '' && name !== activeTeam.name;

  return (
    <>
      <SettingsSections>
        <SettingsSection
          title="General"
          actions={
            <>
              <Button
                type="submit"
                form="team-general"
                size="sm"
                loading={saving}
                disabled={!dirty}
              >
                Save changes
              </Button>
              {saved && <span className="text-sm text-success">Saved</span>}
            </>
          }
        >
          <form
            id="team-general"
            onSubmit={handleSaveName}
            className="grid gap-5 sm:grid-cols-2"
          >
            <FormField
              id="team-name"
              label="Team name"
              value={name}
              error={saveError ?? undefined}
              onChange={(e) => {
                setName(e.target.value);
                setSaved(false);
              }}
            />
            <ReadOnlyField
              label="Slug"
              value={activeTeam.slug}
              hint="Part of your portals' addresses. It can't be changed."
            />
          </form>
        </SettingsSection>
        {getPlugins().flatMap((plugin) =>
          (plugin.teamSettingsSections ?? []).map((Section, i) => (
            <Section key={`${plugin.name}:${i}`} team={activeTeam} />
          ))
        )}
        {myRole === 'owner' && (
          <SettingsSection
            variant="danger"
            title="Danger zone"
            actions={
              <Button
                variant="danger"
                size="sm"
                onClick={() => setDeleteOpen(true)}
              >
                <Trash2 size={14} />
                Delete team
              </Button>
            }
          >
            <p className="text-sm font-medium text-text-primary">
              Delete this team
            </p>
            <p className="mt-0.5 text-sm text-text-muted">
              Permanently deletes all projects, traces, and data.
              <DeletionNotices team={activeTeam} />
            </p>
          </SettingsSection>
        )}
      </SettingsSections>

      {deleteOpen && (
        <DeleteModal
          title="Delete team"
          description={
            <>
              This will permanently delete <strong>{activeTeam.name}</strong>{' '}
              and all its projects, traces, API keys, and members. This action
              cannot be undone.
              <DeletionNotices team={activeTeam} />
            </>
          }
          confirmText={activeTeam.name}
          actionLabel="Delete team"
          onConfirm={handleDelete}
          onClose={() => setDeleteOpen(false)}
        />
      )}
    </>
  );
}

export default function ManagementPage() {
  return (
    <>
      <PageHeader
        title="Team settings"
        subtitle="Your team's name and settings."
      />
      <PageBody>
        <ManagementPageContent />
      </PageBody>
    </>
  );
}
