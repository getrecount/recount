import { useState } from 'react';
import { Link, useNavigate, useParams } from '@tanstack/react-router';
import { useQuery } from '@tanstack/react-query';

import { useAuth } from '@/auth';
import { getAlertRules } from '@/api/alertRules';
import { getIssues } from '@/api/issues';
import { queryKeys } from '@/api/queryKeys';
import Badge from '@/components/Badge';
import Button from '@/components/Button';
import EmptyState from '@/components/EmptyState';
import EnvironmentBadge from '@/components/EnvironmentBadge';
import ErrorMessage from '@/components/ErrorMessage';
import PageHeader, { PageBody } from '@/components/PageHeader';
import Pagination from '@/components/Pagination';
import RefreshButton from '@/components/RefreshButton';
import SegmentedControl from '@/components/SegmentedControl';
import { TableSkeleton, useMinLoadingTime } from '@/components/Skeleton';
import Table, { type Column } from '@/components/Table';
import { useTeam } from '@/contexts/TeamContext';
import { useUpdateIssues } from '@/hooks/useUpdateIssues';
import type { Issue, IssueStatus } from '@/types/issue';
import { formatRelativeTime } from '@/utils/format';

const EMPTY: Record<IssueStatus, { title: string; description: string }> = {
  open: {
    title: 'No open issues',
    description:
      'When a trace has an error or warning, it appears here. The same one happening again is counted, not listed twice.'
  },
  resolved: {
    title: 'Nothing resolved yet',
    description:
      "Resolve an issue once it's fixed. It reopens if it happens again."
  },
  muted: {
    title: 'Nothing muted',
    description:
      "Mute an issue you don't need to hear about. It's still counted, but never emailed."
  }
};

export default function IssuesPage() {
  const params = useParams({ strict: false });
  const teamId = params.teamId!;
  const projectSlug = params.projectSlug!;
  const { getToken } = useAuth();
  const navigate = useNavigate();
  const { myRole } = useTeam();
  const canManage = myRole === 'owner' || myRole === 'admin';

  const [status, setStatus] = useState<IssueStatus>('open');
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<string[]>([]);

  const query = useQuery({
    queryKey: queryKeys.issues(teamId, projectSlug, status, page),
    queryFn: async ({ signal }) => {
      const token = await getToken();
      if (!token) {
        throw new Error('Not authenticated');
      }
      return getIssues(token, teamId, projectSlug, { status, page, signal });
    }
  });
  const rules = useQuery({
    queryKey: queryKeys.alertRules(teamId, projectSlug),
    queryFn: async ({ signal }) => {
      const token = await getToken();
      if (!token) {
        throw new Error('Not authenticated');
      }
      return getAlertRules(token, teamId, projectSlug, signal);
    }
  });
  const update = useUpdateIssues(teamId, projectSlug);

  const show = (next: { status?: IssueStatus; page?: number }) => {
    setStatus(next.status ?? status);
    setPage(next.page ?? 1);
    setSelected([]);
  };

  const showSkeleton = useMinLoadingTime(query.isPending);
  const issues = query.data?.data ?? [];
  const meta = query.data?.meta;
  // Refetching can take a selected issue off the page.
  const chosen = issues.filter((i) => selected.includes(i.id));

  const change = (to: IssueStatus) =>
    update.mutate(
      { ids: chosen.map((i) => i.id), status: to },
      // The page they were on may be gone.
      { onSuccess: () => show({}) }
    );

  const columns: Column<Issue>[] = [
    {
      key: 'select',
      header: '',
      shrink: true,
      render: (i) => (
        <input
          type="checkbox"
          aria-label={`Select ${i.label}`}
          checked={selected.includes(i.id)}
          onClick={(e) => e.stopPropagation()}
          onChange={(e) =>
            setSelected(
              e.target.checked
                ? [...selected, i.id]
                : selected.filter((id) => id !== i.id)
            )
          }
        />
      )
    },
    {
      key: 'issue',
      header: 'Issue',
      render: (i) => (
        <div className="flex flex-col gap-1">
          <div className="flex flex-wrap items-center gap-2">
            <Badge
              label={i.level === 'error' ? 'Error' : 'Warning'}
              variant={i.level === 'error' ? 'danger' : 'warning'}
            />
            <Link
              to="/$teamId/$projectSlug/issues/$issueId"
              params={{ teamId, projectSlug, issueId: i.id }}
              onClick={(e) => e.stopPropagation()}
              className="font-medium hover:underline"
            >
              {i.label}
            </Link>
            {i.status === 'open' && i.dateReopened && (
              <Badge label="Reopened" variant="neutral" />
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2 text-text-muted">
            {i.name}
            {i.environment && <EnvironmentBadge environment={i.environment} />}
          </div>
        </div>
      )
    },
    {
      key: 'runs',
      header: 'Runs',
      align: 'right',
      render: (i) => i.runCount.toLocaleString()
    },
    {
      key: 'first',
      header: 'First seen',
      render: (i) => formatRelativeTime(i.firstSeen)
    },
    {
      key: 'last',
      header: 'Last seen',
      render: (i) => formatRelativeTime(i.lastSeen)
    }
  ];

  return (
    <>
      <PageHeader
        title="Issues"
        subtitle="Errors and warnings from this project's traces, grouped."
        actions={<RefreshButton queries={[query]} />}
        toolbar={
          <div className="flex min-h-9 flex-wrap items-center gap-3">
            <SegmentedControl
              label="Show"
              value={status}
              onChange={(s) => show({ status: s })}
              segments={[
                { value: 'open', label: 'Open' },
                { value: 'resolved', label: 'Resolved' },
                { value: 'muted', label: 'Muted' }
              ]}
            />
            {chosen.length > 0 && (
              <>
                <span className="text-sm text-text-muted">
                  {chosen.length} selected
                </span>
                {status !== 'resolved' && (
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={update.isPending}
                    onClick={() => change('resolved')}
                  >
                    Resolve
                  </Button>
                )}
                {status === 'open' ? (
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={update.isPending}
                    onClick={() => change('muted')}
                  >
                    Mute
                  </Button>
                ) : (
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={update.isPending}
                    onClick={() => change('open')}
                  >
                    {status === 'muted' ? 'Unmute' : 'Reopen'}
                  </Button>
                )}
              </>
            )}
          </div>
        }
      />
      <PageBody className="gap-4">
        {canManage && rules.data?.length === 0 && (
          <p className="text-sm text-text-muted">
            Nobody is emailed about issues yet.{' '}
            <Link
              to="/$teamId/$projectSlug/settings"
              params={{ teamId, projectSlug }}
              className="text-text-primary underline"
            >
              Add an alert rule
            </Link>
          </p>
        )}
        {update.isError && (
          <ErrorMessage message="Couldn't update the issues. Try again." />
        )}
        {query.isError ? (
          <ErrorMessage message="Couldn't load this project's issues." />
        ) : showSkeleton ? (
          <TableSkeleton columns={5} />
        ) : issues.length === 0 && page === 1 ? (
          <EmptyState
            tone={status === 'open' ? 'ok' : undefined}
            {...EMPTY[status]}
          />
        ) : (
          <>
            <Table
              columns={columns}
              rows={issues}
              rowKey={(i) => i.id}
              onRowClick={(i) =>
                navigate({
                  to: '/$teamId/$projectSlug/issues/$issueId',
                  params: { teamId, projectSlug, issueId: i.id }
                })
              }
            />
            {meta && (
              <Pagination {...meta} onPageChange={(p) => show({ page: p })} />
            )}
          </>
        )}
      </PageBody>
    </>
  );
}
