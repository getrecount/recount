import Badge from '@/components/Badge';
import EnvironmentBadge from '@/components/EnvironmentBadge';
import ErrorMessage from '@/components/ErrorMessage';
import { SectionHeader } from '@/components/PageHeader';
import Skeleton from '@/components/Skeleton';
import { Hash } from '@/components/reports/ReportDetail';
import TraceViewer from '@/components/records/TraceViewer';
import { ApiError } from '@/api/client';
import { useRecord } from '@/hooks/useRecordsApi';
import type { RecordsApi } from '@/api/records';
import { formatInstant, formatRecordValue } from '@/utils/recordFormat';
import { formatRange, reportRange } from '@/utils/reportFormat';
import type { IncludedIn, RecordDetail, VisibleField } from '@/types/record';
import type { Span, TraceDetail } from '@/types/trace';

// The trace comes from the live tables while kept, then the archive.

// An archived trace has no expiry or alert status, so status is derived from its spans.
function toTraceDetail(data: unknown, source: 'live' | 'archive'): TraceDetail {
  const trace = data as TraceDetail & { spans: Span[] };
  if (source === 'live') {
    return trace;
  }
  const alerts = trace.spans.flatMap(
    (s) => (s as { alerts?: { status?: string }[] | null }).alerts ?? []
  );
  return {
    ...trace,
    sandbox: false,
    dateExpires: trace.dateExpires ?? null,
    alertStatus: alerts.some((a) => a.status === 'error')
      ? 'error'
      : alerts.some((a) => a.status === 'warn')
        ? 'warn'
        : null
  } as TraceDetail;
}

const PROBLEMS: Record<string, string> = {
  missing: 'Missing',
  ambiguous: 'More than one step had this name; the first was used',
  unreadable: "Couldn't be read as this type",
  not_a_single_value: 'Held more than one value'
};

function FieldGroup({
  title,
  fields,
  detail,
  timezone
}: {
  title: string;
  fields: VisibleField[];
  detail: RecordDetail;
  timezone?: string;
}) {
  if (fields.length === 0) {
    return null;
  }
  return (
    <section className="flex flex-col gap-3">
      <SectionHeader title={title} />
      <dl className="card grid gap-x-8 gap-y-5 p-5 sm:grid-cols-2 lg:grid-cols-3">
        {fields.map((f) => {
          const problem = detail.record.problems?.[f.key];
          return (
            <div key={f.key} className="min-w-0">
              <dt
                className="text-xs text-text-muted"
                title={f.description || undefined}
              >
                {f.label}
              </dt>
              <dd
                className={`mt-1 text-text-primary ${f.type === 'id' ? 'break-all font-mono text-[13px]' : 'break-words text-sm'}`}
              >
                {formatRecordValue(
                  detail.record.values[f.key],
                  f.type,
                  timezone,
                  f.places
                )}
                {problem && (
                  <Badge
                    label={PROBLEMS[problem] ?? problem}
                    variant="warning"
                    className="ml-2"
                  />
                )}
              </dd>
            </div>
          );
        })}
      </dl>
    </section>
  );
}

function IncludedInList({
  reports,
  onOpenReport
}: {
  reports: IncludedIn[];
  onOpenReport?: (reportId: string) => void;
}) {
  return (
    <section className="flex flex-col gap-3">
      <SectionHeader title="Included in" />
      {reports.length === 0 ? (
        <p className="text-sm text-text-muted">
          No issued report or export includes this record yet.
        </p>
      ) : (
        <ul className="card divide-y divide-border">
          {reports.map((r) => (
            <li key={r.id} className="space-y-1 px-4 py-3">
              <div className="flex items-center gap-2 text-sm">
                {onOpenReport ? (
                  <button
                    type="button"
                    onClick={() => onOpenReport(r.id)}
                    className="font-medium text-text-primary hover:underline"
                  >
                    {r.name}
                  </button>
                ) : (
                  <span className="font-medium text-text-primary">
                    {r.name}
                  </span>
                )}
                <span className="text-text-muted">
                  {r.kind === 'export' ? 'Export' : 'Report'} ·{' '}
                  {formatRange(reportRange(r))} · issued{' '}
                  {formatInstant(r.dateCreated)}
                </span>
                {r.dateFiguresChanged && (
                  <Badge label="Figures changed since" variant="warning" />
                )}
              </div>
              {(r.pdfHash ?? r.csvHashes[0]) && (
                <Hash value={r.pdfHash ?? r.csvHashes[0]} />
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export default function RecordDetailView({
  api,
  recordSetId,
  traceId,
  childOrder,
  portal,
  timezone,
  onOpenReport
}: {
  api: RecordsApi;
  recordSetId: string;
  traceId: string;
  childOrder: number | null;
  portal: boolean;
  timezone?: string;
  onOpenReport?: (reportId: string) => void;
}) {
  const query = useRecord(api, recordSetId, traceId, childOrder);
  if (query.isPending) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-40 w-full" />
        <Skeleton className="h-96 w-full" />
      </div>
    );
  }
  if (query.isError) {
    return (
      <ErrorMessage
        message={
          query.error instanceof ApiError && query.error.status === 404
            ? 'This record could not be found.'
            : "This record couldn't be loaded."
        }
        variant="banner"
      />
    );
  }
  const detail = query.data;
  const { record } = detail;
  return (
    <div className="flex flex-col gap-8">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-sm">
        <span className="text-text-primary">
          {formatInstant(record.dateCreated, timezone)}
          {record.item !== null && (
            <span className="text-text-muted"> · Item {record.item}</span>
          )}
        </span>
        <span className="text-text-muted">
          {detail.recordSet.name} · version {record.recordSetVersion}
        </span>
        {record.environment && (
          <EnvironmentBadge environment={record.environment} />
        )}
        {record.status && (
          <Badge
            label={record.status === 'error' ? 'Error' : 'Warning'}
            variant={record.status === 'error' ? 'danger' : 'warning'}
          />
        )}
        {record.live && (
          <span title="This day’s data is still coming in, so these values may be updated">
            <Badge label="Provisional" variant="info" />
          </span>
        )}
      </div>
      <FieldGroup
        title="Inputs"
        fields={detail.fields.filter((f) => f.group === 'input')}
        detail={detail}
        timezone={timezone}
      />
      <FieldGroup
        title="Outputs"
        fields={detail.fields.filter((f) => f.group === 'output')}
        detail={detail}
        timezone={timezone}
      />
      {record.alerts && record.alerts.length > 0 && (
        <section className="flex flex-col gap-3">
          <SectionHeader title="Alerts" />
          <ul className="card divide-y divide-border">
            {record.alerts.map((a, i) => (
              <li
                key={i}
                className={`px-4 py-3 text-sm ${a.status === 'error' ? 'text-danger' : 'text-warning'}`}
              >
                {a.reason}
              </li>
            ))}
          </ul>
        </section>
      )}
      <section className="flex flex-col gap-3">
        <SectionHeader
          title={portal ? 'The run' : 'Trace'}
          actions={
            detail.trace?.source === 'archive' && (
              <Badge label="From the archive" variant="neutral" />
            )
          }
        />
        {detail.trace ? (
          <TraceViewer
            trace={toTraceDetail(detail.trace.data, detail.trace.source)}
            portal={portal}
          />
        ) : (
          <p className="card px-4 py-6 text-sm text-text-muted">
            This {portal ? 'run' : 'trace'} is no longer kept. Its record, and
            any report or export that included it, still stand.
          </p>
        )}
      </section>
      <IncludedInList reports={detail.includedIn} onOpenReport={onOpenReport} />
    </div>
  );
}
