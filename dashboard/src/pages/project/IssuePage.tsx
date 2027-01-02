import { Link, useNavigate, useParams } from '@tanstack/react-router';
import { useQuery } from '@tanstack/react-query';
import { format, parseISO } from 'date-fns';
import { ArrowRight, Check } from 'lucide-react';

import { useAuth } from '@/auth';
import { ApiError } from '@/api/client';
import { getIssue } from '@/api/issues';
import { queryKeys } from '@/api/queryKeys';
import Badge from '@/components/Badge';
import Button, { buttonClassName } from '@/components/Button';
import EmptyState from '@/components/EmptyState';
import EnvironmentBadge from '@/components/EnvironmentBadge';
import ErrorMessage from '@/components/ErrorMessage';
import IssueActivity from '@/components/IssueActivity';
import { MetadataEntry } from '@/components/MetadataEntry';
import PageHeader, { PageBody, SectionHeader } from '@/components/PageHeader';
import { TableSkeleton, useMinLoadingTime } from '@/components/Skeleton';
import Table, { type Column } from '@/components/Table';
import { Tooltip } from '@/components/Tooltip';
import { useTeam } from '@/contexts/TeamContext';
import { useUpdateIssues } from '@/hooks/useUpdateIssues';
import type { SpanAlertCheck } from '@/types/trace';
import type { IssueDetail, IssueRun, IssueStatus } from '@/types/issue';
import { formatDuration } from '@/utils/format';

const STATUS: Record<IssueStatus, string> = {
  open: 'Open',
  resolved: 'Resolved',
  muted: 'Muted'
};

const NEXT: Record<IssueStatus, string> = {
  open: 'Resolve it once it’s fixed, or mute it to stop emails about it.',
  resolved: 'It reopens if it happens again.',
  muted: 'It’s still counted, but never emailed.'
};

const fullDate = (date: string) => format(parseISO(date), 'd MMM yyyy, h:mm a');

const plural = (n: number, noun: string) =>
  `${n.toLocaleString()} ${noun}${n === 1 ? '' : 's'}`;

function Actions({
  issue,
  update
}: {
  issue: IssueDetail;
  update: ReturnType<typeof useUpdateIssues>;
}) {
  const set = (status: IssueStatus) =>
    update.mutate({ ids: [issue.id], status });
  return (
    <>
      {issue.status === 'open' ? (
        <Button
          variant="secondary"
          disabled={update.isPending}
          onClick={() => set('muted')}
        >
          Mute
        </Button>
      ) : (
        <Button
          variant="secondary"
          disabled={update.isPending}
          onClick={() => set('open')}
        >
          {issue.status === 'muted' ? 'Unmute' : 'Reopen'}
        </Button>
      )}
      {issue.status !== 'resolved' && (
        <Button disabled={update.isPending} onClick={() => set('resolved')}>
          <Check size={14} /> Resolve
        </Button>
      )}
    </>
  );
}

function Checks({ checks }: { checks: SpanAlertCheck[] }) {
  return (
    <dl className="grid gap-x-8 gap-y-3 sm:grid-cols-2">
      {checks.map((c, i) => (
        <div key={i} className="min-w-0">
          {c.value === undefined ? (
            // The target says what was wrong instead.
            <dd className="text-sm text-text-primary">{c.target}</dd>
          ) : (
            <>
              <dt className="text-xs text-text-muted">{c.target ?? 'Value'}</dt>
              <dd className="mt-0.5 font-mono text-lg tabular-nums text-text-primary">
                {c.value.toLocaleString()}
              </dd>
            </>
          )}
        </div>
      ))}
    </dl>
  );
}

function LatestRun({
  run,
  target
}: {
  run: IssueRun;
  target: { teamId: string; projectSlug: string };
}) {
  const [alert] = run.alerts;
  const metadata = Object.entries(run.metadata ?? {});
  const elsewhere = run.alertCount - 1;
  return (
    <section className="flex flex-col gap-3">
      <SectionHeader
        title="Last time it happened"
        actions={
          <Link
            to="/$teamId/$projectSlug/traces/$traceId"
            params={{ ...target, traceId: run.trace! }}
            hash={alert && `span-${alert.spanId}`}
            className={buttonClassName('secondary', '', 'sm')}
          >
            Open trace <ArrowRight size={13} />
          </Link>
        }
      />
      <div className="card divide-y divide-border">
        {alert && (
          <div className="flex flex-col gap-4 p-5">
            <div>
              {/* In full: the page's title is cut short when it's long. */}
              <p className="break-words text-sm font-medium text-text-primary">
                {alert.label}
              </p>
              <p className="mt-1 text-xs text-text-muted">
                {[
                  alert.spanName !== alert.label && alert.spanName,
                  elsewhere > 0 &&
                    `${plural(elsewhere, 'other place')} in this trace`,
                  fullDate(run.dateCreated)
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </p>
            </div>
            {alert.checks.length > 0 && <Checks checks={alert.checks} />}
            {alert.checkCount > alert.checks.length && (
              <p className="text-xs text-text-muted">
                {`${alert.checkCount - alert.checks.length} more in the trace`}
              </p>
            )}
          </div>
        )}
        {metadata.length > 0 && (
          <div className="grid grid-cols-2 gap-x-8 gap-y-3 p-5 lg:grid-cols-4">
            {metadata.map(([key, value]) => (
              <MetadataEntry
                key={key}
                metaKey={key}
                value={String(value ?? '')}
              />
            ))}
          </div>
        )}
      </div>
    </section>
  );
}

function DailyRuns({ issue }: { issue: IssueDetail }) {
  const { dailyRuns } = issue;
  const max = Math.max(1, ...dailyRuns.map((d) => d.count));
  const total = dailyRuns.reduce((sum, d) => sum + d.count, 0);
  const day = (date: string) => format(parseISO(date), 'd MMM');
  return (
    <section className="card flex flex-col gap-4 p-5">
      <div className="flex items-baseline justify-between gap-4">
        <h2 className="label-mono text-text-muted">Last 30 days</h2>
        <span className="text-sm tabular-nums text-text-secondary">
          {plural(total, 'run')}
        </span>
      </div>
      <div
        role="img"
        aria-label={`${plural(total, 'run')} in the last 30 days`}
        className="flex h-16 items-end gap-1"
      >
        {dailyRuns.map((d) => (
          <Tooltip
            key={d.date}
            side="top"
            label={`${day(d.date)} · ${plural(d.count, 'run')}`}
            className="flex h-full min-w-0 flex-1 items-end"
          >
            <div
              className={`w-full rounded-[2px] ${d.count === 0 ? 'bg-bg-overlay' : issue.level === 'error' ? 'bg-chart-error' : 'bg-chart-warn'}`}
              style={{
                height: d.count ? `${Math.max(8, (d.count / max) * 100)}%` : 2
              }}
            />
          </Tooltip>
        ))}
      </div>
      <div className="flex justify-between text-xs text-text-muted">
        <span>{day(dailyRuns[0].date)}</span>
        <span>Today</span>
      </div>
    </section>
  );
}

function Details({ issue }: { issue: IssueDetail }) {
  const facts: [string, React.ReactNode][] = [
    ['Runs affected', issue.runCount.toLocaleString()],
    ['First seen', fullDate(issue.firstSeen)],
    ['Last seen', fullDate(issue.lastSeen)],
    ['Workflow', issue.name],
    ...(issue.environment
      ? [['Environment', issue.environment] as [string, string]]
      : [])
  ];
  return (
    <div className="card divide-y divide-border">
      <div className="flex flex-col gap-2 p-5">
        <p className="text-sm font-medium text-text-primary">
          {STATUS[issue.status]}
        </p>
        <p className="text-xs text-text-muted">{NEXT[issue.status]}</p>
      </div>
      <dl className="flex flex-col gap-3 p-5 text-sm">
        {facts.map(([name, value]) => (
          <div key={name} className="flex justify-between gap-4">
            <dt className="shrink-0 text-text-muted">{name}</dt>
            <dd className="min-w-0 break-words text-right tabular-nums text-text-primary">
              {value}
            </dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

function Runs({
  issue,
  target
}: {
  issue: IssueDetail;
  target: { teamId: string; projectSlug: string };
}) {
  const navigate = useNavigate();
  const columns: Column<IssueRun>[] = [
    {
      key: 'when',
      header: 'When',
      render: (r) => (
        <Link
          to="/$teamId/$projectSlug/traces/$traceId"
          params={{ ...target, traceId: r.trace! }}
          hash={r.alerts[0] && `span-${r.alerts[0].spanId}`}
          onClick={(e) => e.stopPropagation()}
          className="whitespace-nowrap hover:underline"
        >
          {fullDate(r.dateCreated)}
        </Link>
      )
    },
    {
      key: 'where',
      header: 'Where',
      render: ({ alerts: [alert], alertCount }) =>
        alert && (
          <div>
            {alert.spanName}
            {alertCount > 1 && (
              <span className="text-text-muted">
                {` and ${plural(alertCount - 1, 'other')}`}
              </span>
            )}
            {alert.label !== issue.label && (
              <div className="text-xs text-text-muted">{alert.label}</div>
            )}
          </div>
        )
    },
    {
      key: 'values',
      header: 'Values',
      render: ({ alerts: [alert] }) => {
        const first = alert?.checks[0];
        return (
          first && (
            <div>
              <span className="text-text-secondary">{first.target}</span>{' '}
              {first.value !== undefined && (
                <span className="font-mono tabular-nums">
                  {first.value.toLocaleString()}
                </span>
              )}
              {alert.checkCount > 1 && (
                <span className="text-text-muted">{` and ${alert.checkCount - 1} more`}</span>
              )}
            </div>
          )
        );
      }
    },
    {
      key: 'duration',
      header: 'Duration',
      align: 'right',
      render: (r) => (
        <span className="tabular-nums text-text-secondary">
          {formatDuration(r.durationMs)}
        </span>
      )
    }
  ];
  return (
    <section className="flex flex-col gap-3">
      <SectionHeader title="Latest runs" />
      <Table
        columns={columns.filter(
          (c) =>
            c.key !== 'values' ||
            issue.runs.some((r) => r.alerts[0]?.checks.length)
        )}
        rows={issue.runs}
        rowKey={(r) => String(r.id)}
        onRowClick={(r) =>
          navigate({
            to: '/$teamId/$projectSlug/traces/$traceId',
            params: { ...target, traceId: r.trace! },
            hash: r.alerts[0] && `span-${r.alerts[0].spanId}`
          })
        }
      />
    </section>
  );
}

export default function IssuePage() {
  const params = useParams({ strict: false });
  const teamId = params.teamId!;
  const projectSlug = params.projectSlug!;
  const issueId = params.issueId!;
  const target = { teamId, projectSlug };
  const { getToken } = useAuth();
  const navigate = useNavigate();
  const { myRole } = useTeam();
  const update = useUpdateIssues(teamId, projectSlug);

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
              navigate({ to: '/$teamId/$projectSlug/issues', params: target })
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
        actions={issue && <Actions issue={issue} update={update} />}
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
            {update.isError && (
              <ErrorMessage message="Couldn't update the issue. Try again." />
            )}
            <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_20rem]">
              <div className="flex min-w-0 flex-col gap-6">
                {issue.kind === 'ingest' ? (
                  <p className="text-sm text-text-secondary">
                    Recount couldn&apos;t store these traces.{' '}
                    {myRole === 'member' ? (
                      'A developer on your team can see why under Ingest failures.'
                    ) : (
                      <Link
                        to="/$teamId/$projectSlug/ingest-failures"
                        params={target}
                        className="text-text-primary underline"
                      >
                        See why in Ingest failures
                      </Link>
                    )}
                  </p>
                ) : issue.runs.length === 0 ? (
                  <p className="text-sm text-text-muted">
                    The traces of its runs have expired.
                  </p>
                ) : (
                  <LatestRun run={issue.runs[0]} target={target} />
                )}
                <DailyRuns issue={issue} />
                {issue.kind === 'alert' && issue.runs.length > 0 && (
                  <Runs issue={issue} target={target} />
                )}
              </div>
              <aside className="flex min-w-0 flex-col gap-6">
                <Details issue={issue} />
                <IssueActivity
                  key={issue.id}
                  issueId={issue.id}
                  events={issue.events}
                  {...target}
                />
              </aside>
            </div>
          </>
        )}
      </PageBody>
    </>
  );
}
