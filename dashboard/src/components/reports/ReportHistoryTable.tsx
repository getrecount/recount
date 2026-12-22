import { useNavigate, useParams } from '@tanstack/react-router';
import { Loader2 } from 'lucide-react';

import Badge from '@/components/Badge';
import { Tooltip } from '@/components/Tooltip';
import { formatRelativeTime } from '@/utils/format';
import {
  formatRange,
  reportRange,
  requesterOf,
  shortHash
} from '@/utils/reportFormat';
import type { Report } from '@/types/report';

const th = 'px-4 py-3 text-left label-mono text-text-muted';

export function ReportStatusBadge({
  report
}: {
  report: Pick<Report, 'status'> &
    Partial<Pick<Report, 'errorMessage' | 'dateExpires' | 'dateDeleted'>>;
}) {
  if (report.dateDeleted) {
    return <Badge label="Deleted" variant="neutral" />;
  }
  // A pending report with an error is waiting to try again.
  if (report.status === 'pending' && report.errorMessage) {
    return (
      <Tooltip label={report.errorMessage}>
        <Badge label="Retrying" variant="warning" />
      </Tooltip>
    );
  }
  if (report.status === 'pending') {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-control bg-info-muted px-2 py-0.5 text-xs font-medium text-info">
        <Loader2 size={11} className="animate-spin" />
        Generating
      </span>
    );
  }
  if (report.status === 'failed') {
    return (
      <Tooltip label={report.errorMessage ?? 'Generation failed'}>
        <Badge label="Failed" variant="danger" />
      </Tooltip>
    );
  }
  if (report.dateExpires && new Date(report.dateExpires) <= new Date()) {
    return <Badge label="Expired" variant="neutral" />;
  }
  return <Badge label="Complete" variant="success" />;
}

export function AttentionCount({ count }: { count: number | null }) {
  if (count === null) {
    return <span className="text-text-muted">–</span>;
  }
  if (count === 0) {
    return <span className="text-text-muted">None</span>;
  }
  return (
    <span className="inline-flex items-center rounded-control bg-warning-muted px-2 py-0.5 text-xs font-medium text-warning">
      {count} to review
    </span>
  );
}

export function PortalName({ name }: { name: string | null }) {
  return name ? (
    <span className="text-text-secondary">{name}</span>
  ) : (
    <span className="text-text-muted">Team only</span>
  );
}

export default function ReportHistoryTable({
  reports,
  showTemplate = false,
  showPortal = false,
  showVersion = false
}: {
  reports: Report[];
  showTemplate?: boolean;
  showPortal?: boolean;
  showVersion?: boolean;
}) {
  const { teamId, projectSlug } = useParams({ strict: false });
  const navigate = useNavigate();

  return (
    <div className="card overflow-hidden">
      <table className="w-full">
        <thead>
          <tr className="border-b border-border">
            <th className={th}>Period</th>
            {showTemplate && <th className={th}>Template</th>}
            {showPortal && <th className={th}>Portal</th>}
            {showVersion && <th className={th}>Version</th>}
            <th className={th}>Status</th>
            <th className={th}>Needs attention</th>
            <th className={th}>Generated</th>
            <th className={th}>Hash</th>
          </tr>
        </thead>
        <tbody>
          {reports.map((report) => (
            <tr
              key={report.id}
              onClick={() =>
                navigate({
                  to: '/$teamId/$projectSlug/reports/$reportId',
                  params: {
                    teamId: teamId!,
                    projectSlug: projectSlug!,
                    reportId: report.id
                  }
                })
              }
              className="cursor-pointer border-b border-border last:border-0 hover:bg-bg-elevated/50"
            >
              <td className="px-4 py-3 text-sm font-medium text-text-primary">
                {formatRange(reportRange(report))}
                {report.dateFiguresChanged ? (
                  <span className="ml-2 text-xs font-normal text-warning">
                    Figures changed
                  </span>
                ) : (
                  report.status === 'complete' &&
                  !report.final && (
                    <span className="ml-2 text-xs font-normal text-warning">
                      Provisional
                    </span>
                  )
                )}
              </td>
              {showTemplate && (
                <td className="px-4 py-3 text-sm text-text-secondary">
                  {report.templateName}
                  {report.templateDeleted && (
                    <span className="text-text-muted"> (deleted)</span>
                  )}
                </td>
              )}
              {showPortal && (
                <td className="px-4 py-3 text-sm">
                  <PortalName name={report.portalName} />
                </td>
              )}
              {showVersion && (
                <td className="px-4 py-3 font-mono text-sm text-text-secondary">
                  {report.templateVersion ? `v${report.templateVersion}` : '–'}
                </td>
              )}
              <td className="px-4 py-3">
                <ReportStatusBadge report={report} />
              </td>
              <td className="px-4 py-3 text-sm">
                <AttentionCount count={report.attentionCount} />
              </td>
              <td className="px-4 py-3 text-sm text-text-secondary">
                {formatRelativeTime(report.dateCreated)}
                <span className="text-text-muted">
                  {' · '}
                  {report.scheduled
                    ? 'Scheduled'
                    : (requesterOf(report) ?? 'On demand')}
                </span>
              </td>
              <td className="px-4 py-3 font-mono text-xs text-text-muted">
                {report.pdfHash ? shortHash(report.pdfHash) : '–'}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
