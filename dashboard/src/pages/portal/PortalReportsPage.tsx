import { useNavigate } from '@tanstack/react-router';
import { ChevronRight, Loader2 } from 'lucide-react';

import EmptyState from '@/components/EmptyState';
import ErrorMessage from '@/components/ErrorMessage';
import PageHeader, { PageBody } from '@/components/PageHeader';
import { TableSkeleton, useMinLoadingTime } from '@/components/Skeleton';
import { AttentionCount } from '@/components/reports/ReportHistoryTable';
import type { PortalNavigate } from '@/hooks/usePortalAwareNav';
import { usePortalReports } from '@/hooks/usePortalReports';
import { useRouteSlugs } from '@/contexts/PortalBrandingContext';
import { portalPath } from '@/config';
import { formatDay, formatRange, reportRange } from '@/utils/reportFormat';
import type { PortalReportList } from '@/types/report';

type Row = PortalReportList['reports'][number];

function ReportNote({ report }: { report: Row }) {
  if (report.status === 'queued') {
    return <span className="text-text-muted">Queued</span>;
  }
  if (report.status === 'generating') {
    return (
      <span className="inline-flex items-center gap-1 text-text-muted">
        <Loader2 size={11} className="animate-spin" />
        Generating
      </span>
    );
  }
  if (report.status === 'failed') {
    return <span className="text-danger">Failed. Please try again.</span>;
  }
  if (report.expired) {
    return <span className="text-text-muted">Expired</span>;
  }
  if (report.replacedBy) {
    return <span className="text-text-muted">Replaced by a newer report</span>;
  }
  if (!report.final) {
    return <span className="text-warning">Provisional</span>;
  }
  return null;
}

// Read-only: portal members never generate reports.
export default function PortalReportsPage() {
  const { portalSlug } = useRouteSlugs();
  const navigate = useNavigate() as unknown as PortalNavigate;
  const query = usePortalReports();
  const showSkeleton = useMinLoadingTime(query.isPending);
  const reports = query.data?.reports ?? [];

  return (
    <>
      <PageHeader
        title="Reports"
        subtitle="Reports from your team and the exports you've taken, newest first."
      />
      <PageBody>
        {showSkeleton ? (
          <TableSkeleton columns={4} />
        ) : query.isError ? (
          <ErrorMessage
            message="Reports couldn't be loaded."
            variant="banner"
          />
        ) : reports.length === 0 ? (
          <EmptyState
            title="No reports yet"
            description="Reports issued to you will appear here."
          />
        ) : (
          <ul className="border-t border-border">
            {reports.map((report) => (
              <li key={report.id} className="border-b border-border">
                <button
                  type="button"
                  disabled={report.status !== 'complete'}
                  onClick={() =>
                    navigate({
                      to: portalPath(portalSlug!, `/reports/${report.id}`)
                    })
                  }
                  className="-mx-3 grid w-[calc(100%+1.5rem)] grid-cols-[minmax(0,1fr)_auto] items-center gap-x-5 gap-y-1.5 rounded-surface px-3 py-4 text-left transition-colors hover:bg-text-primary/[0.035] focus-visible:outline-2 disabled:cursor-default disabled:hover:bg-transparent focus-visible:outline-accent sm:grid-cols-[minmax(0,1fr)_auto_7rem_1rem]"
                >
                  <div className="min-w-0">
                    <p className="truncate text-base font-semibold tracking-[-0.01em] text-text-primary">
                      {report.templateName}
                    </p>
                    <p className="mt-1 text-[13px] text-text-secondary">
                      {formatRange(reportRange(report))}
                      <span className="ml-2">
                        <ReportNote report={report} />
                      </span>
                    </p>
                  </div>
                  <span className="text-sm">
                    <AttentionCount count={report.attentionCount} />
                  </span>
                  <span className="col-span-2 text-[13px] text-text-secondary sm:col-span-1 sm:text-right">
                    <span className="sm:hidden">Issued </span>
                    {formatDay(report.dateCreated)}
                  </span>
                  <ChevronRight
                    aria-hidden
                    size={16}
                    className="hidden text-text-muted sm:block"
                  />
                </button>
              </li>
            ))}
          </ul>
        )}
      </PageBody>
    </>
  );
}
