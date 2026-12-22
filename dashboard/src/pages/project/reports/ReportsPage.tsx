import { useState } from 'react';
import { useAuth } from '@/auth';
import { useNavigate, useParams } from '@tanstack/react-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, Tag } from 'lucide-react';

import Button from '@/components/Button';
import EmptyState from '@/components/EmptyState';
import ErrorMessage from '@/components/ErrorMessage';
import Modal from '@/components/Modal';
import PageHeader, {
  PageBody,
  PageHeaderButton,
  SectionHeader
} from '@/components/PageHeader';
import { TableSkeleton, useMinLoadingTime } from '@/components/Skeleton';
import ReportHistoryTable, {
  AttentionCount,
  PortalName,
  ReportStatusBadge
} from '@/components/reports/ReportHistoryTable';
import {
  createReportTemplate,
  getReportPortals,
  getDefaultReportTemplates,
  getReportTemplates,
  getReports
} from '@/api/reports';
import { ApiError } from '@/api/client';
import { queryKeys } from '@/api/queryKeys';
import { formatRelativeTime } from '@/utils/format';
import {
  describeAudience,
  describePeriod,
  pendingRefetch
} from '@/utils/reportFormat';
import { useRecordsFeature } from '@/hooks/useRecordsFeature';
import type { DefaultTemplateKey, ReportTemplateSummary } from '@/types/report';
import Select from '@/components/Select';

function NewTemplateModal({ onClose }: { onClose: () => void }) {
  const { teamId, projectSlug } = useParams({ strict: false });
  const { getToken } = useAuth();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const records = useRecordsFeature();
  const defaultsQuery = useQuery({
    queryKey: queryKeys.defaultReportTemplates(teamId!, projectSlug!),
    queryFn: async ({ signal }) => {
      const token = await getToken();
      if (!token) {
        throw new Error('Not authenticated');
      }
      return getDefaultReportTemplates(token, teamId!, projectSlug!, signal);
    },
    staleTime: Infinity
  });
  const options = defaultsQuery.data ?? [];
  const [chosen, setChosen] = useState<DefaultTemplateKey | null>(null);
  const selected = chosen ?? options[0]?.key ?? null;
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleCreate() {
    if (!selected) {
      return;
    }
    setCreating(true);
    setError(null);
    try {
      const token = await getToken();
      if (!token) {
        return;
      }
      const template = await createReportTemplate(
        token,
        teamId!,
        projectSlug!,
        selected
      );
      await queryClient.invalidateQueries({
        queryKey: queryKeys.reportTemplates(teamId!, projectSlug!)
      });
      navigate({
        to: '/$teamId/$projectSlug/reports/templates/$templateId',
        params: {
          teamId: teamId!,
          projectSlug: projectSlug!,
          templateId: template.id
        }
      });
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : 'Failed to create the template. Please try again.'
      );
      setCreating(false);
    }
  }

  return (
    <Modal
      open
      size="lg"
      onClose={onClose}
      title="New report template"
      description="Pick a starting point. You can change its filters, thresholds and period afterwards."
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button
            loading={creating}
            disabled={!selected}
            onClick={handleCreate}
          >
            Create template
          </Button>
        </>
      }
    >
      <div role="radiogroup" className="space-y-2">
        {defaultsQuery.isPending && (
          <p className="text-sm text-text-muted">Loading templates…</p>
        )}
        {options.map((option) => (
          <button
            key={option.key}
            role="radio"
            aria-checked={selected === option.key}
            onClick={() => setChosen(option.key)}
            className={`w-full rounded-control border px-4 py-3 text-left transition-colors ${
              selected === option.key
                ? 'border-border-strong bg-bg-elevated'
                : 'border-border hover:bg-bg-elevated/50'
            }`}
          >
            <p className="text-sm font-medium text-text-primary">
              {option.name}
            </p>
            <p className="mt-0.5 text-sm text-text-muted">
              {option.description}
            </p>
          </button>
        ))}
      </div>
      {records.enabled && (
        <p className="mt-4 text-sm text-text-muted">
          To report on specific records, filter them in{' '}
          <button
            type="button"
            onClick={() =>
              navigate({
                to: '/$teamId/$projectSlug/records',
                params: { teamId: teamId!, projectSlug: projectSlug! }
              })
            }
            className="underline hover:text-text-primary"
          >
            Records
          </button>{' '}
          and choose Add to a report.
        </p>
      )}
      {error && <ErrorMessage message={error} variant="banner" />}
    </Modal>
  );
}

function TemplatesTable({
  templates,
  showPortal
}: {
  templates: ReportTemplateSummary[];
  showPortal: boolean;
}) {
  const { teamId, projectSlug } = useParams({ strict: false });
  const navigate = useNavigate();
  const th = 'px-4 py-3 text-left label-mono text-text-muted';
  return (
    <div className="card overflow-hidden">
      <table className="w-full">
        <thead>
          <tr className="border-b border-border">
            <th className={th}>Template</th>
            {showPortal && <th className={th}>Portal</th>}
            <th className={th}>Period</th>
            <th className={th}>Last report</th>
            <th className={th}>Needs attention</th>
          </tr>
        </thead>
        <tbody>
          {templates.map((template) => (
            <tr
              key={template.id}
              onClick={() =>
                navigate({
                  to: '/$teamId/$projectSlug/reports/templates/$templateId',
                  params: {
                    teamId: teamId!,
                    projectSlug: projectSlug!,
                    templateId: template.id
                  }
                })
              }
              className="cursor-pointer border-b border-border last:border-0 hover:bg-bg-elevated/50"
            >
              <td className="px-4 py-3">
                <p className="text-sm font-medium text-text-primary">
                  {template.name}
                </p>
                {template.description && (
                  <p className="mt-0.5 line-clamp-1 max-w-xl text-xs text-text-muted">
                    {template.description}
                  </p>
                )}
              </td>
              {showPortal && (
                <td className="px-4 py-3 text-sm">
                  <PortalName name={describeAudience(template)} />
                </td>
              )}
              <td className="px-4 py-3 text-sm text-text-secondary">
                {describePeriod(template.period)}
                {template.scheduled && (
                  <span className="ml-2 text-xs text-text-muted">
                    {template.period.kind === 'previous_week'
                      ? 'Sent weekly'
                      : 'Sent monthly'}
                  </span>
                )}
              </td>
              <td className="px-4 py-3 text-sm text-text-secondary">
                {template.lastReport ? (
                  <span className="flex items-center gap-2">
                    <ReportStatusBadge report={template.lastReport} />
                    {formatRelativeTime(template.lastReport.dateCreated)}
                  </span>
                ) : (
                  <span className="text-text-muted">Never generated</span>
                )}
              </td>
              <td className="px-4 py-3 text-sm">
                <AttentionCount
                  count={template.lastReport?.attentionCount ?? null}
                />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export default function ReportsPage() {
  const { teamId, projectSlug } = useParams({ strict: false });
  const { getToken } = useAuth();
  const navigate = useNavigate();
  const [creating, setCreating] = useState(false);
  // History filter: a portal's ID, 'none' for team-only, '' for all.
  const [portalFilter, setPortalFilter] = useState('');
  const portalOption =
    portalFilter === ''
      ? undefined
      : portalFilter === 'none'
        ? null
        : portalFilter;

  const portalsQuery = useQuery({
    queryKey: queryKeys.reportPortals(teamId!, projectSlug!),
    queryFn: async ({ signal }) => {
      const token = await getToken();
      if (!token) {
        throw new Error('Not authenticated');
      }
      return getReportPortals(token, teamId!, projectSlug!, signal);
    },
    enabled: !!teamId && !!projectSlug
  });

  const templatesQuery = useQuery({
    queryKey: queryKeys.reportTemplates(teamId!, projectSlug!),
    queryFn: async ({ signal }) => {
      const token = await getToken();
      if (!token) {
        throw new Error('Not authenticated');
      }
      return getReportTemplates(token, teamId!, projectSlug!, signal);
    },
    enabled: !!teamId && !!projectSlug
  });

  const reportsQuery = useQuery({
    queryKey: queryKeys.reports(teamId!, projectSlug!, undefined, portalOption),
    queryFn: async ({ signal }) => {
      const token = await getToken();
      if (!token) {
        throw new Error('Not authenticated');
      }
      return getReports(token, teamId!, projectSlug!, {
        portal: portalOption,
        signal
      });
    },
    placeholderData: (previous) => previous,
    enabled: !!teamId && !!projectSlug,
    refetchInterval: (query) => pendingRefetch(query.state.data)
  });

  const showSkeleton = useMinLoadingTime(
    templatesQuery.isPending || reportsQuery.isPending
  );
  const templates = templatesQuery.data ?? [];
  const reports = reportsQuery.data ?? [];
  const portals = portalsQuery.data ?? [];
  const showPortal = portals.length > 0;
  const empty =
    templates.length === 0 && reports.length === 0 && portalFilter === '';

  return (
    <>
      <PageHeader
        title="Reports"
        subtitle="PDF reports on how this project's workflows are running, generated on demand or on a schedule. Each one can be checked on the verify page."
        actions={
          <>
            <PageHeaderButton
              onClick={() =>
                navigate({
                  to: '/$teamId/$projectSlug/reports/labels',
                  params: { teamId: teamId!, projectSlug: projectSlug! }
                })
              }
            >
              <Tag size={13} />
              Labels
            </PageHeaderButton>
            {!showSkeleton && !empty && (
              <PageHeaderButton onClick={() => setCreating(true)}>
                <Plus size={13} />
                New template
              </PageHeaderButton>
            )}
          </>
        }
      />
      <PageBody>
        {showSkeleton ? (
          <TableSkeleton columns={4} />
        ) : empty ? (
          <EmptyState
            title="No reports yet"
            description="Create a template to generate a report on this project's runs."
            action={
              <Button onClick={() => setCreating(true)}>
                <Plus size={14} />
                New template
              </Button>
            }
          />
        ) : (
          <>
            <section className="space-y-3">
              <SectionHeader title="Templates" />
              {templates.length > 0 ? (
                <TemplatesTable templates={templates} showPortal={showPortal} />
              ) : (
                <p className="text-sm text-text-muted">No templates.</p>
              )}
            </section>
            <section className="space-y-3">
              <div className="flex items-end justify-between gap-4">
                <SectionHeader
                  title="Recent reports"
                  subtitle="Every report generated for this project, newest first."
                />
                {showPortal && (
                  <Select
                    aria-label="Show reports for"
                    value={portalFilter}
                    onChange={(e) => setPortalFilter(e.target.value)}
                    size="sm"
                  >
                    <option value="">All reports</option>
                    <option value="none">Team only</option>
                    {portals.map((portal) => (
                      <option key={portal.id} value={portal.id}>
                        {portal.name}
                      </option>
                    ))}
                  </Select>
                )}
              </div>
              {reports.length > 0 ? (
                <ReportHistoryTable
                  reports={reports}
                  showTemplate
                  showPortal={showPortal}
                />
              ) : (
                <p className="text-sm text-text-muted">
                  {portalFilter === ''
                    ? 'No reports generated yet. Open a template to generate one.'
                    : 'No reports for this portal yet.'}
                </p>
              )}
            </section>
          </>
        )}
      </PageBody>
      {creating && <NewTemplateModal onClose={() => setCreating(false)} />}
    </>
  );
}
