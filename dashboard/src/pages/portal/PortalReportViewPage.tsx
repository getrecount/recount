import { useAuth } from '@/auth';
import { useNavigate, useParams } from '@tanstack/react-router';
import { useQuery } from '@tanstack/react-query';

import ErrorMessage from '@/components/ErrorMessage';
import { usePageName } from '@/contexts/SidebarNavContext';
import PageHeader, { PageBody, SectionHeader } from '@/components/PageHeader';
import Skeleton, { useMinLoadingTime } from '@/components/Skeleton';
import IssuedFiles from '@/components/reports/IssuedFiles';
import { fileLabel, orderFiles } from '@/utils/recordFormat';
import { Detail, Fingerprints } from '@/components/reports/ReportDetail';
import {
  getPortalReport,
  getPortalReportDownloadUrl,
  getPortalReportFileDownloadUrl
} from '@/api/reports';
import { queryKeys } from '@/api/queryKeys';
import { useResolvedTeamId } from '@/contexts/TeamContext';
import { useRouteSlugs } from '@/contexts/PortalBrandingContext';
import { portalPath } from '@/config';
import type { PortalNavigate } from '@/hooks/usePortalAwareNav';
import {
  formatDay,
  formatRange,
  isExportSnapshot,
  reportCode,
  reportRange
} from '@/utils/reportFormat';
import type { PortalReportDetail } from '@/types/report';

// Never shows who generated it or from what.
function ReportDetails({ report }: { report: PortalReportDetail }) {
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
          <Detail label="Issued">{formatDay(report.dateCreated)}</Detail>
          <Detail label="Kept until">
            {report.dateExpires ? formatDay(report.dateExpires) : 'Forever'}
          </Detail>
        </dl>
        <div className="border-t border-border p-4">
          <Fingerprints
            entries={[
              ...(report.snapshotHash
                ? [
                    {
                      label: 'Data (printed on the PDF)',
                      value: report.snapshotHash
                    }
                  ]
                : []),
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

export default function PortalReportViewPage() {
  const { reportId } = useParams({ strict: false }) as { reportId: string };
  const portalSlug = useRouteSlugs().portalSlug!;
  const teamSlug = useResolvedTeamId()!;
  const { getToken } = useAuth();
  const navigate = useNavigate() as unknown as PortalNavigate;
  const query = useQuery({
    queryKey: queryKeys.portalReport(teamSlug, portalSlug, reportId),
    queryFn: async ({ signal }) => {
      const token = await getToken();
      if (!token) {
        throw new Error('Not authenticated');
      }
      return getPortalReport(token, teamSlug, portalSlug, reportId, signal);
    },
    staleTime: Infinity,
    refetchOnWindowFocus: false
  });

  const report = query.data;
  const showSkeleton = useMinLoadingTime(query.isPending);
  const range = report ? reportRange(report) : null;
  const reportName =
    report && range ? `${report.templateName}: ${formatRange(range)}` : null;
  usePageName(reportName);

  return (
    <>
      <PageHeader
        breadcrumbs={[
          {
            label: 'Reports',
            onClick: () => navigate({ to: portalPath(portalSlug, '/reports') })
          },
          { label: range ? formatRange(range) : 'Report' }
        ]}
        title={reportName ?? undefined}
      />
      <PageBody className="max-w-5xl">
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
            {report.expired ? (
              <p className="rounded-control border border-border bg-bg-elevated px-3 py-2 text-sm text-text-secondary">
                This report has expired and can no longer be viewed or
                downloaded. Copies already downloaded can still be checked as
                genuine.
              </p>
            ) : (
              !report.final && (
                <p className="rounded-control bg-warning-muted px-3 py-2 text-sm text-warning">
                  Provisional: some days’ data was still coming in when this
                  report was issued, so its figures may not be the final ones.
                </p>
              )
            )}
            <IssuedFiles
              // An export has no PDF: its CSV is the file.
              pdf={
                report.pdfHash
                  ? {
                      available: !report.expired,
                      download: async () => {
                        const token = await getToken();
                        if (!token) {
                          throw new Error('Not authenticated');
                        }
                        return getPortalReportDownloadUrl(
                          token,
                          teamSlug,
                          portalSlug,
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
                return getPortalReportFileDownloadUrl(
                  token,
                  teamSlug,
                  portalSlug,
                  reportId,
                  fileId
                );
              }}
            />
            <ReportDetails report={report} />
          </>
        )}
      </PageBody>
    </>
  );
}
