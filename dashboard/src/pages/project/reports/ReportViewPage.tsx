import { useState } from 'react';
import { useAuth } from '@/auth';
import { Link, useNavigate, useParams } from '@tanstack/react-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Loader2, RefreshCw, Trash2 } from 'lucide-react';

import DeleteModal from '@/components/DeleteModal';
import ErrorMessage from '@/components/ErrorMessage';
import PageHeader, {
  PageBody,
  PageHeaderButton,
  SectionHeader
} from '@/components/PageHeader';
import Skeleton, { useMinLoadingTime } from '@/components/Skeleton';
import Table from '@/components/Table';
import IssuedFiles from '@/components/reports/IssuedFiles';
import { fileLabel, orderFiles } from '@/utils/recordFormat';
import { Detail, Fingerprints } from '@/components/reports/ReportDetail';
import { ReportStatusBadge } from '@/components/reports/ReportHistoryTable';
import {
  deleteReport,
  getReport,
  getReportDownloadUrl,
  getReportFileDownloadUrl,
  regenerateReport
} from '@/api/reports';
import { useTeam } from '@/contexts/TeamContext';
import { ApiError } from '@/api/client';
import { queryKeys } from '@/api/queryKeys';
import {
  formatRange,
  isExportSnapshot,
  reportCode,
  reportRange,
  requesterOf
} from '@/utils/reportFormat';
import type { ReportDelivery, ReportDetail } from '@/types/report';

function formatInstant(iso: string, timezone?: string): string {
  return new Intl.DateTimeFormat('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    timeZone: timezone
  }).format(new Date(iso));
}

// Provenance and verification, below the report.
function ReportDetails({ report }: { report: ReportDetail }) {
  const { teamId, projectSlug } = useParams({ strict: false }) as {
    teamId: string;
    projectSlug: string;
  };
  const range = reportRange(report);
  const records =
    report.snapshot && !isExportSnapshot(report.snapshot)
      ? report.snapshot.records
      : undefined;
  return (
    <section className="space-y-3">
      <SectionHeader title="Details" />
      <div className="card">
        <dl className="grid gap-x-6 gap-y-4 p-4 sm:grid-cols-2 lg:grid-cols-4">
          <Detail label="Report ID">
            <span className="font-mono">
              {reportCode(report.id, range.start)}
            </span>
          </Detail>
          <Detail label="Period" note={report.timezone}>
            {formatRange(range)}
          </Detail>
          <Detail
            label="Generated"
            note={
              report.scheduled
                ? 'On schedule'
                : `By ${requesterOf(report) ?? 'a team member'}`
            }
          >
            {formatInstant(report.dateCreated)}
          </Detail>
          <Detail label="Kept until">
            {report.dateExpires ? formatInstant(report.dateExpires) : 'Forever'}
          </Detail>
          <Detail label="Shown to">
            {report.portalName ? `${report.portalName} portal` : 'Team only'}
          </Detail>
          {report.kind === 'export' ? (
            <Detail label="Export">{report.templateName}</Detail>
          ) : (
            <Detail
              label="Template"
              note={
                report.templateDeleted || !report.template ? (
                  `Version ${report.templateVersion} · since deleted`
                ) : (
                  <Link
                    to="/$teamId/$projectSlug/reports/templates/$templateId/versions/$version"
                    params={{
                      teamId,
                      projectSlug,
                      templateId: report.template,
                      version: String(report.templateVersion)
                    }}
                    className="underline hover:text-text-primary"
                  >
                    Version {report.templateVersion}
                  </Link>
                )
              }
            >
              {report.templateName}
            </Detail>
          )}
          {!isExportSnapshot(report.snapshot) &&
            report.snapshot?.hasPrevious && (
              <Detail label="Previous period figures">
                {report.snapshot.comparedWith ? (
                  <Link
                    to="/$teamId/$projectSlug/reports/$reportId"
                    params={{
                      teamId,
                      projectSlug,
                      reportId: report.snapshot.comparedWith.reportId
                    }}
                    className="text-text-secondary underline hover:text-text-primary"
                  >
                    As sent in the last report
                  </Link>
                ) : (
                  'Recalculated'
                )}
              </Detail>
            )}
          {report.supersedes && (
            <Detail label="Replaces">
              <Link
                to="/$teamId/$projectSlug/reports/$reportId"
                params={{ teamId, projectSlug, reportId: report.supersedes }}
                className="text-text-secondary underline hover:text-text-primary"
              >
                An earlier report for this period
              </Link>
            </Detail>
          )}
        </dl>
        <div className="border-t border-border p-4">
          <Fingerprints
            entries={[
              {
                label: 'Data (printed on the PDF)',
                value: report.snapshotHash
              },
              ...(report.pdfHash
                ? [{ label: 'PDF', value: report.pdfHash }]
                : []),
              ...orderFiles(report.files, records).map((file) => ({
                label: fileLabel(file, records),
                value: file.sha256
              }))
            ]}
          />
        </div>
      </div>
    </section>
  );
}

function deliveryStatus(delivery: ReportDelivery): string {
  if (delivery.status === 'sent') {
    return formatInstant(delivery.dateSent!);
  }
  return delivery.status === 'failed' ? 'Failed to send' : 'Sending…';
}

function SentTo({ deliveries }: { deliveries: ReportDelivery[] }) {
  return (
    <section className="space-y-3">
      <SectionHeader
        title="Sent to"
        subtitle="Who this report was emailed to."
      />
      <Table
        columns={[
          {
            key: 'who',
            header: 'Who',
            render: (delivery) => (
              <>
                {delivery.name ?? delivery.email}
                {delivery.name && (
                  <span className="block text-text-muted">
                    {delivery.email}
                  </span>
                )}
              </>
            )
          },
          {
            key: 'as',
            header: 'As',
            render: (delivery) => (
              <span className="text-text-secondary">
                {delivery.audience === 'portal'
                  ? 'Portal member'
                  : 'Team member'}
              </span>
            )
          },
          {
            key: 'sent',
            header: 'Sent',
            render: (delivery) => (
              <span
                className={
                  delivery.status === 'failed'
                    ? 'text-danger'
                    : 'text-text-muted'
                }
              >
                {deliveryStatus(delivery)}
              </span>
            )
          }
        ]}
        rows={deliveries}
        rowKey={(delivery) => delivery.email}
      />
    </section>
  );
}

export default function ReportViewPage() {
  const { teamId, projectSlug, reportId } = useParams({ strict: false }) as {
    teamId: string;
    projectSlug: string;
    reportId: string;
  };
  const { getToken } = useAuth();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { myRole } = useTeam();
  const [actionError, setActionError] = useState<string | null>(null);
  const [regenerating, setRegenerating] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);

  // Each fetch of a complete report is logged as a view, so don't refetch on focus.
  const query = useQuery({
    queryKey: queryKeys.report(teamId, projectSlug, reportId),
    queryFn: async ({ signal }) => {
      const token = await getToken();
      if (!token) {
        throw new Error('Not authenticated');
      }
      return getReport(token, teamId, projectSlug, reportId, signal);
    },
    staleTime: Infinity,
    refetchOnWindowFocus: false,
    refetchInterval: (q) => (q.state.data?.status === 'pending' ? 4000 : false)
  });

  const report = query.data;
  const showSkeleton = useMinLoadingTime(query.isPending);
  const range = report ? reportRange(report) : null;

  // A new report for the same period; this one stays as it was.
  async function handleRegenerate() {
    setRegenerating(true);
    setActionError(null);
    try {
      const token = await getToken();
      if (!token) {
        return;
      }
      const created = await regenerateReport(
        token,
        teamId,
        projectSlug,
        reportId
      );
      queryClient.invalidateQueries({
        queryKey: ['teams', teamId, projectSlug, 'reports']
      });
      navigate({
        to: '/$teamId/$projectSlug/reports/$reportId',
        params: { teamId, projectSlug, reportId: created.id }
      });
    } catch (err) {
      setActionError(
        err instanceof ApiError
          ? err.message
          : 'Failed to regenerate. Please try again.'
      );
    } finally {
      setRegenerating(false);
    }
  }

  async function handleDelete() {
    const token = await getToken();
    if (!token) {
      return;
    }
    await deleteReport(token, teamId, projectSlug, reportId);
    setDeleteOpen(false);
    // A deleted report has no snapshot, so refetching isn't logged as a view.
    await queryClient.invalidateQueries({
      queryKey: ['teams', teamId, projectSlug, 'reports']
    });
  }

  const deleted = !!report?.dateDeleted;
  // An export is the view it was asked for; export it again instead.
  const canRegenerate =
    !!report &&
    report.kind === 'summary' &&
    report.status !== 'pending' &&
    !deleted;
  const canDelete =
    !!report &&
    report.status !== 'pending' &&
    !deleted &&
    (myRole === 'owner' || myRole === 'admin');

  return (
    <>
      <PageHeader
        breadcrumbs={[
          {
            label: 'Reports',
            onClick: () =>
              navigate({
                to: '/$teamId/$projectSlug/reports',
                params: { teamId, projectSlug }
              })
          },
          ...(report
            ? [
                report.templateDeleted || !report.template
                  ? // No template page to go back to.
                    {
                      label: report.template
                        ? `${report.templateName} (deleted)`
                        : report.templateName
                    }
                  : {
                      label: report.templateName,
                      onClick: () =>
                        navigate({
                          to: '/$teamId/$projectSlug/reports/templates/$templateId',
                          params: {
                            teamId,
                            projectSlug,
                            templateId: report.template!
                          }
                        })
                    }
              ]
            : []),
          { label: range ? formatRange(range) : 'Report' }
        ]}
        title={
          report && range
            ? `${report.templateName}: ${formatRange(range)}`
            : undefined
        }
        subtitle={
          report && range ? (
            <>
              <span className="font-mono">
                {reportCode(report.id, range.start)}
              </span>
              {' · Generated '}
              {formatInstant(report.dateCreated)}
              {report.scheduled ? ' on schedule' : ''}
            </>
          ) : undefined
        }
        badges={report ? <ReportStatusBadge report={report} /> : undefined}
        actions={
          canRegenerate || canDelete ? (
            <>
              {canRegenerate && (
                <PageHeaderButton
                  onClick={handleRegenerate}
                  disabled={regenerating}
                >
                  {regenerating ? (
                    <Loader2 size={13} className="animate-spin" />
                  ) : (
                    <RefreshCw size={13} />
                  )}
                  Regenerate
                </PageHeaderButton>
              )}
              {canDelete && (
                <PageHeaderButton
                  variant="danger"
                  onClick={() => setDeleteOpen(true)}
                >
                  <Trash2 size={13} />
                  Delete
                </PageHeaderButton>
              )}
            </>
          ) : undefined
        }
      />
      {deleteOpen && (
        <DeleteModal
          title="Delete this report?"
          description="This permanently deletes the report, so no one will be able to view or download it. Copies you've already shared can still be checked on the verify page."
          confirmText="delete"
          onConfirm={handleDelete}
          onClose={() => setDeleteOpen(false)}
        />
      )}
      <PageBody className="max-w-5xl">
        {actionError && <ErrorMessage message={actionError} variant="banner" />}
        {showSkeleton ? (
          <div className="space-y-4">
            <Skeleton className="h-28 w-full" />
            <Skeleton className="h-64 w-full" />
          </div>
        ) : query.isError || !report ? (
          <ErrorMessage
            message="This report couldn't be loaded."
            variant="banner"
          />
        ) : (
          <>
            {deleted && (
              <p className="rounded-control border border-border bg-bg-elevated px-3 py-2 text-sm text-text-secondary">
                This report was deleted
                {report.deletedByName
                  ? ` by ${report.deletedByName}`
                  : ''} on {formatInstant(report.dateDeleted!)}. It can no
                longer be viewed or downloaded, but copies you've already shared
                can still be checked on the verify page.
              </p>
            )}
            {report.dateFiguresChanged && !deleted && (
              <p className="rounded-control bg-warning-muted px-3 py-2 text-sm text-warning">
                Figures have changed since this report was generated: its
                period's figures were updated on{' '}
                {formatInstant(report.dateFiguresChanged)}, after data arrived
                late or its portal's filter changed. This report stays as it was
                issued. Regenerate it for the current figures.
              </p>
            )}
            {report.status === 'complete' && !report.final && !deleted && (
              <p className="rounded-control bg-warning-muted px-3 py-2 text-sm text-warning">
                Provisional: some days’ data was still coming in when this
                report was generated. Regenerate it later for the final figures.
              </p>
            )}
            {report.status === 'pending' && (
              <div className="flex items-center gap-2 text-sm text-text-muted">
                <Loader2 size={14} className="animate-spin" />
                {report.errorMessage
                  ? `The last attempt didn't finish (${report.errorMessage}). Trying again shortly.`
                  : "Generating. This page updates when it's ready."}
              </div>
            )}
            {report.status === 'failed' && (
              <ErrorMessage
                message={`This report couldn't be generated: ${report.errorMessage ?? 'unknown error'}.${canRegenerate ? ' Regenerate it to try again.' : ''}`}
                variant="banner"
              />
            )}
            {report.status === 'complete' && report.expired && !deleted && (
              <p className="rounded-control border border-border bg-bg-elevated px-3 py-2 text-sm text-text-secondary">
                This report has expired and can no longer be viewed or
                downloaded, but copies you've already shared can still be
                checked on the verify page.
              </p>
            )}
            {!deleted && (
              <IssuedFiles
                pdf={
                  // An export has no PDF: its CSV is the file.
                  report.pdfHash
                    ? {
                        available: !report.expired,
                        download: async () => {
                          const token = await getToken();
                          if (!token) {
                            throw new Error('Not authenticated');
                          }
                          return getReportDownloadUrl(
                            token,
                            teamId,
                            projectSlug,
                            reportId
                          );
                        }
                      }
                    : undefined
                }
                files={report.files}
                records={
                  report.snapshot && !isExportSnapshot(report.snapshot)
                    ? report.snapshot.records
                    : undefined
                }
                download={async (fileId) => {
                  const token = await getToken();
                  if (!token) {
                    throw new Error('Not authenticated');
                  }
                  return getReportFileDownloadUrl(
                    token,
                    teamId,
                    projectSlug,
                    reportId,
                    fileId
                  );
                }}
              />
            )}
            {report.deliveries.length > 0 && (
              <SentTo deliveries={report.deliveries} />
            )}
            <ReportDetails report={report} />
          </>
        )}
      </PageBody>
    </>
  );
}
