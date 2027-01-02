import { useState } from 'react';
import { useParams } from '@tanstack/react-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus } from 'lucide-react';

import { useAuth } from '@/auth';
import {
  deleteAlertRule,
  getAlertRules,
  type AlertRule
} from '@/api/alertRules';
import { queryKeys } from '@/api/queryKeys';
import { getTeamMembers } from '@/api/teams';
import { getTraceGroups } from '@/api/traceGroups';
import { getTraceEnvironments } from '@/api/traces';
import Button from '@/components/Button';
import ErrorMessage from '@/components/ErrorMessage';
import SettingsSection from '@/components/SettingsSection';
import { TableSkeleton, useMinLoadingTime } from '@/components/Skeleton';
import Table, { type Column } from '@/components/Table';
import { joinList } from '@/utils/format';
import { personName } from '@/utils/person';
import AlertRuleModal from './AlertRuleModal';

// As the API allows.
const MAX_RULES = 20;
const SUGGEST_FROM_DAYS = 30;

const day = (daysAgo: number) =>
  new Date(Date.now() - daysAgo * 86_400_000).toISOString().slice(0, 10);

export default function AlertRulesSection() {
  const params = useParams({ strict: false });
  const teamId = params.teamId!;
  const projectSlug = params.projectSlug!;
  const { getToken } = useAuth();
  const queryClient = useQueryClient();

  const [editing, setEditing] = useState<AlertRule | 'new' | null>(null);
  const [deleteFailed, setDeleteFailed] = useState(false);

  const requireToken = async () => {
    const token = await getToken();
    if (!token) {
      throw new Error('Not authenticated');
    }
    return token;
  };
  const key = queryKeys.alertRules(teamId, projectSlug);
  const rulesQuery = useQuery({
    queryKey: key,
    queryFn: async ({ signal }) =>
      getAlertRules(await requireToken(), teamId, projectSlug, signal)
  });
  const membersQuery = useQuery({
    queryKey: queryKeys.teamMembers(teamId),
    queryFn: async ({ signal }) =>
      getTeamMembers(await requireToken(), teamId, signal)
  });
  const environmentsQuery = useQuery({
    queryKey: queryKeys.traceEnvironments(
      teamId,
      projectSlug,
      undefined,
      false
    ),
    queryFn: async ({ signal }) =>
      getTraceEnvironments(
        await requireToken(),
        teamId,
        projectSlug,
        false,
        undefined,
        signal
      ),
    enabled: editing !== null
  });
  const range = { from: day(SUGGEST_FROM_DAYS), to: day(0) };
  const groupsQuery = useQuery({
    queryKey: queryKeys.traceGroups(teamId, projectSlug, undefined, range),
    queryFn: async ({ signal }) =>
      getTraceGroups(await requireToken(), teamId, projectSlug, {
        ...range,
        signal
      }),
    enabled: editing !== null
  });

  const showSkeleton = useMinLoadingTime(
    rulesQuery.isPending || membersQuery.isPending
  );
  const rules = rulesQuery.data ?? [];
  const members = (membersQuery.data ?? []).filter(
    (m) => m.status === 'active'
  );
  const refresh = () => queryClient.invalidateQueries({ queryKey: key });

  async function remove(rule: AlertRule) {
    setDeleteFailed(false);
    try {
      await deleteAlertRule(await requireToken(), teamId, projectSlug, rule.id);
    } catch {
      setDeleteFailed(true);
    }
    await refresh();
  }

  const columns: Column<AlertRule>[] = [
    {
      key: 'about',
      header: 'Email about',
      render: (r) => (
        <div className="flex flex-col gap-0.5">
          <span>
            {r.frequency === 'every' ? 'Every run with ' : 'New '}
            {r.level === 'error' ? 'errors' : 'errors and warnings'}
          </span>
          <span className="text-text-muted">
            {r.workflows ? joinList(r.workflows) : 'All workflows'},{' '}
            {r.environments ? joinList(r.environments) : 'all environments'}
          </span>
        </div>
      )
    },
    {
      key: 'who',
      header: 'Who',
      render: (r) => {
        const names = members
          .filter((m) => r.recipients.includes(m.id))
          .map(personName);
        return names.length > 0 ? (
          joinList(names)
        ) : (
          <span className="text-warning">Nobody still on the team</span>
        );
      }
    },
    {
      key: 'actions',
      header: '',
      shrink: true,
      render: (r) => (
        <div className="flex justify-end gap-3">
          <button
            onClick={() => setEditing(r)}
            className="text-sm text-text-secondary hover:text-text-primary hover:underline"
          >
            Edit
          </button>
          <button
            onClick={() => void remove(r)}
            className="text-sm text-danger hover:underline"
          >
            Delete
          </button>
        </div>
      )
    }
  ];

  return (
    <SettingsSection
      title="Alerts"
      subtitle="Who is emailed when this project's traces have errors or warnings, or can't be recorded."
      actions={
        <Button
          variant="secondary"
          size="sm"
          disabled={
            !rulesQuery.isSuccess ||
            !membersQuery.isSuccess ||
            rules.length >= MAX_RULES
          }
          onClick={() => setEditing('new')}
        >
          <Plus size={14} /> New alert rule
        </Button>
      }
    >
      {rulesQuery.isError || membersQuery.isError ? (
        <ErrorMessage message="Couldn't load this project's alert rules." />
      ) : showSkeleton ? (
        <TableSkeleton columns={3} />
      ) : rules.length === 0 ? (
        <p className="text-sm text-text-muted">
          Nobody is emailed yet. Issues still appear on the Issues page.
        </p>
      ) : (
        <Table columns={columns} rows={rules} rowKey={(r) => r.id} />
      )}
      {deleteFailed && (
        <ErrorMessage message="Couldn't delete the rule. Try again." />
      )}
      {editing && (
        <AlertRuleModal
          teamSlug={teamId}
          projectSlug={projectSlug}
          rule={editing === 'new' ? null : editing}
          members={members}
          environments={environmentsQuery.data ?? []}
          workflows={[
            ...new Set((groupsQuery.data ?? []).map((g) => g.name))
          ].sort()}
          onSaved={() => {
            void refresh();
            setEditing(null);
          }}
          onClose={() => setEditing(null)}
        />
      )}
    </SettingsSection>
  );
}
