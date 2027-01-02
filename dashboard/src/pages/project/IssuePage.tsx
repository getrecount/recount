import { useState } from 'react';
import { Link, useNavigate, useParams } from '@tanstack/react-router';
import { useQuery } from '@tanstack/react-query';
import { format, parseISO } from 'date-fns';

import { useAuth } from '@/auth';
import { ApiError } from '@/api/client';
import { getIssue } from '@/api/issues';
import { queryKeys } from '@/api/queryKeys';
import Badge from '@/components/Badge';
import Button from '@/components/Button';
import EmptyState from '@/components/EmptyState';
import EnvironmentBadge from '@/components/EnvironmentBadge';
import ErrorMessage from '@/components/ErrorMessage';
import PageHeader, { PageBody, SectionHeader } from '@/components/PageHeader';
import { TableSkeleton, useMinLoadingTime } from '@/components/Skeleton';
import Table from '@/components/Table';
import { fieldClassName } from '@/components/fieldStyles';
import { useTeam } from '@/contexts/TeamContext';
import { useUpdateIssues } from '@/hooks/useUpdateIssues';
import type { IssueDetail, IssueStatus } from '@/types/issue';
import { formatRelativeTime } from '@/utils/format';
import { personName } from '@/utils/person';

const ACTION: Record<IssueStatus, string> = {
  open: 'Reopened',
  resolved: 'Resolved',
  muted: 'Muted'
};

const fullDate = (date: string) => format(parseISO(date), 'd MMM yyyy, h:mm a');

// What was last done to it, and whether it has happened again since.
function history(issue: IssueDetail): string | null {
  if (!issue.dateActioned) {
    return null;
  }
  const by = issue.actionBy ? ` by ${personName(issue.actionBy)}` : '';
  // Reopened by itself: the last thing anyone did was resolve it.
  const did = ACTION[issue.dateReopened ? 'resolved' : issue.status];
  const again = issue.dateReopened
    ? `, then happened again ${formatRelativeTime(issue.dateReopened)}`
    : '';
  return `${did}${by} ${formatRelativeTime(issue.dateActioned)}${again}.`;
}

function Status({
  issue,
  teamId,
  projectSlug
}: {
  issue: IssueDetail;
  teamId: string;
  projectSlug: string;
}) {
  const [note, setNote] = useState('');
  const update = useUpdateIssues(teamId, projectSlug);
  const set = (status: IssueStatus) =>
    update.mutate(
      { ids: [issue.id], status, note: note.trim() || undefined },
      { onSuccess: () => setNote('') }
    );
  const past = history(issue);
  return (
    <div className="card flex flex-col gap-4 p-5">
      {past && (
        <div className="flex flex-col gap-1 text-sm">
          <p className="text-text-secondary">{past}</p>
          {issue.note && (
            <p className="whitespace-pre-wrap text-text-primary">
              {issue.note}
            </p>
          )}
        </div>
      )}
      <div className="flex flex-col gap-1.5">
        <label
          htmlFor="issue-note"
          className="text-sm font-medium text-text-secondary"
        >
          Note (optional)
        </label>
        <textarea
          id="issue-note"
          rows={2}
          maxLength={500}
          value={note}
          onChange={(e) => setNote(e.target.value)}
          className={fieldClassName('md', 'max-w-xl')}
        />
      </div>
      {update.isError && (
        <ErrorMessage message="Couldn't update the issue. Try again." />
      )}
      <div className="flex flex-wrap items-center gap-3">
        {issue.status !== 'resolved' && (
          <Button
            size="sm"
            disabled={update.isPending}
            onClick={() => set('resolved')}
          >
            Resolve
          </Button>
        )}
        {issue.status === 'open' ? (
          <Button
            variant="secondary"
            size="sm"
            disabled={update.isPending}
            onClick={() => set('muted')}
          >
            Mute
          </Button>
        ) : (
          <Button
            variant="secondary"
            size="sm"
            disabled={update.isPending}
            onClick={() => set('open')}
          >
            {issue.status === 'muted' ? 'Unmute' : 'Reopen'}
          </Button>
        )}
        <span className="text-xs text-text-muted">
          A resolved issue reopens if it happens again. A muted one never emails
          anyone.
        </span>
      </div>
    </div>
  );
}

export default function IssuePage() {
  const params = useParams({ strict: false });
  const teamId = params.teamId!;
  const projectSlug = params.projectSlug!;
  const issueId = params.issueId!;
  const { getToken } = useAuth();
  const navigate = useNavigate();
  const { myRole } = useTeam();

  const query = useQuery({
    queryKey: queryKeys.issue(teamId, projectSlug, issueId),
    queryFn: async ({ signal }) => {
      const token = await getToken();
      if (!token) {
        throw new Error('Not authenticated');
      }
      return getIssue(token, teamId, projectSlug, issueId, signal);
    },
    retry: (count, err) =>
      !(err instanceof ApiError && err.status < 500) && count < 3
  });
  const showSkeleton = useMinLoadingTime(query.isPending);
  const issue = query.data;

  return (
    <>
      <PageHeader
        breadcrumbs={[
          {
            label: 'Issues',
            onClick: () =>
              navigate({
                to: '/$teamId/$projectSlug/issues',
                params: { teamId, projectSlug }
              })
          },
          { label: issue?.label ?? 'Issue' }
        ]}
        subtitle={
          issue && (
            <span className="flex flex-wrap items-center gap-2">
              <Badge
                label={issue.level === 'error' ? 'Error' : 'Warning'}
                variant={issue.level === 'error' ? 'danger' : 'warning'}
              />
              {issue.name}
              {issue.environment && (
                <EnvironmentBadge environment={issue.environment} />
              )}
            </span>
          )
        }
      />
      <PageBody>
        {showSkeleton ? (
          <TableSkeleton columns={2} />
        ) : !issue ? (
          query.error instanceof ApiError && query.error.status < 500 ? (
            <EmptyState
              ghost="none"
              title="Issue not found"
              description="It may have been deleted along with its traces."
            />
          ) : (
            <ErrorMessage message="Couldn't load this issue." />
          )
        ) : (
          <>
            <p className="text-sm text-text-secondary">
              {issue.runCount.toLocaleString()}{' '}
              {issue.runCount === 1 ? 'run' : 'runs'}, first seen{' '}
              {fullDate(issue.firstSeen)} and last seen{' '}
              {fullDate(issue.lastSeen)}.
            </p>
            <Status issue={issue} teamId={teamId} projectSlug={projectSlug} />
            {issue.kind === 'ingest' ? (
              <p className="text-sm text-text-secondary">
                Recount couldn&apos;t store these traces.{' '}
                {myRole === 'member' ? (
                  'A developer on your team can see why under Ingest failures.'
                ) : (
                  <Link
                    to="/$teamId/$projectSlug/ingest-failures"
                    params={{ teamId, projectSlug }}
                    className="text-text-primary underline"
                  >
                    See why in Ingest failures
                  </Link>
                )}
              </p>
            ) : (
              <section className="flex flex-col gap-3">
                <SectionHeader title="Latest runs" />
                {issue.runs.length === 0 ? (
                  <p className="text-sm text-text-muted">
                    The traces of its runs have expired.
                  </p>
                ) : (
                  <Table
                    columns={[
                      {
                        key: 'when',
                        header: 'When',
                        render: (r) => (
                          <Link
                            to="/$teamId/$projectSlug/traces/$traceId"
                            params={{ teamId, projectSlug, traceId: r.trace! }}
                            className="hover:underline"
                          >
                            {fullDate(r.dateCreated)}
                          </Link>
                        )
                      },
                      {
                        key: 'trace',
                        header: 'Trace',
                        render: (r) => (
                          <span className="font-mono text-xs text-text-muted">
                            {r.trace}
                          </span>
                        )
                      }
                    ]}
                    rows={issue.runs}
                    rowKey={(r) => String(r.id)}
                  />
                )}
              </section>
            )}
          </>
        )}
      </PageBody>
    </>
  );
}
