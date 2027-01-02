import { useEffect, useState } from 'react';
import { useAuth } from '@/auth';
import { useNavigate, useParams } from '@tanstack/react-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Trash2 } from 'lucide-react';

import Button from '@/components/Button';
import DeleteModal from '@/components/DeleteModal';
import ErrorMessage from '@/components/ErrorMessage';
import AlertRulesSection from './AlertRulesSection';
import ApiKeysSection from './ApiKeysSection';
import EnvironmentPurgeSection from './EnvironmentPurgeSection';
import LookupsSection from './LookupsSection';
import RetainedReportsNotice from '@/components/reports/RetainedReportsNotice';
import SettingsSection, {
  SettingsSectionSkeleton,
  SettingsSections
} from '@/components/SettingsSection';
import PageHeader, { PageBody } from '@/components/PageHeader';
import FormField, { ReadOnlyField } from '@/components/FormField';
import { useMinLoadingTime } from '@/components/Skeleton';
import { getProject, updateProject, deleteProject } from '@/api/projects';
import { ApiError } from '@/api/client';
import { queryKeys } from '@/api/queryKeys';
import { useTeam } from '@/contexts/TeamContext';
import Select from '@/components/Select';

const TIMEZONES = Intl.supportedValuesOf('timeZone');

function SettingsSkeleton() {
  return (
    <SettingsSections>
      <SettingsSectionSkeleton height="h-56" />
      <SettingsSectionSkeleton height="h-40" />
    </SettingsSections>
  );
}

function SettingsPageContent() {
  const { teamId, projectSlug } = useParams({ strict: false });
  const { getToken } = useAuth();
  const navigate = useNavigate();
  const { myRole, myRoleLoading } = useTeam();
  const queryClient = useQueryClient();

  const [name, setName] = useState('');
  const [timezone, setTimezone] = useState('UTC');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [deleteModalOpen, setDeleteModalOpen] = useState(false);

  // Developers get in for API keys only; project details and deletion stay
  // with owners and admins.
  const canManage = myRole === 'owner' || myRole === 'admin';
  const canManageKeys = canManage || myRole === 'developer';

  useEffect(() => {
    if (!myRoleLoading && !canManageKeys) {
      navigate({
        to: '/$teamId/$projectSlug/traces',
        params: { teamId: teamId!, projectSlug: projectSlug! },
        search: { page: 1 },
        replace: true
      });
    }
  }, [canManageKeys, myRoleLoading, navigate, teamId, projectSlug]);

  const projectQuery = useQuery({
    queryKey: queryKeys.project(teamId!, projectSlug!),
    queryFn: async ({ signal }) => {
      const token = await getToken();
      if (!token) {
        throw new Error('Not authenticated');
      }
      return getProject(token, teamId!, projectSlug!, signal);
    },
    enabled: !!teamId && !!projectSlug
  });

  useEffect(() => {
    (async () => {
      if (projectQuery.data) {
        setName(projectQuery.data.name);
        setTimezone(projectQuery.data.timezone ?? 'Australia/Sydney');
      }
    })();
  }, [projectQuery.data]);

  const showSkeleton = useMinLoadingTime(
    projectQuery.isPending || myRoleLoading
  );

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    setSaved(false);
    try {
      const token = await getToken();
      if (!token) {
        return;
      }
      const updated = await updateProject(
        token,
        teamId!,
        projectSlug!,
        name,
        timezone
      );
      queryClient.setQueryData(
        queryKeys.project(teamId!, projectSlug!),
        updated
      );
      queryClient.invalidateQueries({ queryKey: queryKeys.projects(teamId!) });
      setSaved(true);
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : 'Failed to save. Please try again.'
      );
    } finally {
      setSaving(false);
    }
  }

  if (showSkeleton) {
    return <SettingsSkeleton />;
  }
  if (!projectQuery.data) {
    return null;
  }

  const project = projectQuery.data;
  const dirty =
    name !== project.name ||
    timezone !== (project.timezone ?? 'Australia/Sydney');

  return (
    <>
      <SettingsSections>
        {canManage && (
          <SettingsSection
            title="General"
            actions={
              <>
                <Button
                  type="submit"
                  form="project-general"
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
              id="project-general"
              onSubmit={handleSubmit}
              className="space-y-5"
            >
              <div className="grid gap-5 sm:grid-cols-2">
                <FormField
                  id="project-name"
                  label="Project name"
                  value={name}
                  onChange={(e) => {
                    setName(e.target.value);
                    setSaved(false);
                  }}
                />
                <ReadOnlyField
                  label="Slug"
                  value={project.slug}
                  hint="Part of this project's links. It can't be changed."
                />
                <div className="flex flex-col gap-1.5">
                  <label
                    htmlFor="project-timezone"
                    className="text-sm font-medium text-text-secondary"
                  >
                    Report timezone
                  </label>
                  <Select
                    id="project-timezone"
                    value={timezone}
                    onChange={(e) => {
                      setTimezone(e.target.value);
                      setSaved(false);
                    }}
                    size="md"
                  >
                    {TIMEZONES.map((tz) => (
                      <option key={tz} value={tz}>
                        {tz}
                      </option>
                    ))}
                  </Select>
                  <p className="text-xs text-text-muted">
                    Daily summaries and alarm dates are bucketed by this
                    timezone&apos;s calendar day.
                  </p>
                  {timezone !== project.timezone && (
                    <p className="text-xs text-warning">
                      Only affects summaries generated after you save. Existing
                      history stays bucketed under {project.timezone}.
                    </p>
                  )}
                </div>
              </div>
              {error && <ErrorMessage message={error} />}
            </form>
          </SettingsSection>
        )}

        <ApiKeysSection />

        {canManage && <AlertRulesSection />}

        {canManage && <LookupsSection />}

        {canManage && <EnvironmentPurgeSection />}

        {canManage && (
          <SettingsSection
            variant="danger"
            title="Danger zone"
            actions={
              <Button
                variant="danger"
                size="sm"
                onClick={() => setDeleteModalOpen(true)}
              >
                <Trash2 size={14} /> Delete project
              </Button>
            }
          >
            <p className="text-sm font-medium text-text-primary">
              Delete this project
            </p>
            <p className="mt-0.5 text-sm text-text-muted">
              Permanently deletes all traces and data.
            </p>
          </SettingsSection>
        )}
      </SettingsSections>

      {deleteModalOpen && (
        <DeleteModal
          title="Delete project"
          description={
            <>
              This will permanently delete{' '}
              <span className="font-medium text-text-primary">
                {project.name}
              </span>{' '}
              and all its traces. This action cannot be undone.
              <RetainedReportsNotice
                teamSlug={teamId!}
                projectSlug={projectSlug!}
              />
            </>
          }
          confirmText={project.name}
          actionLabel="Delete project"
          onConfirm={async () => {
            const token = await getToken();
            if (!token) {
              return;
            }
            await deleteProject(token, teamId!, projectSlug!);
            queryClient.invalidateQueries({
              queryKey: queryKeys.projects(teamId!)
            });
            navigate({ to: '/$teamId', params: { teamId: teamId! } });
          }}
          onClose={() => setDeleteModalOpen(false)}
        />
      )}
    </>
  );
}

export default function SettingsPage() {
  return (
    <>
      <PageHeader
        title="Project settings"
        subtitle="Project details, API keys, alerts and lookups."
      />
      <PageBody>
        <SettingsPageContent />
      </PageBody>
    </>
  );
}
