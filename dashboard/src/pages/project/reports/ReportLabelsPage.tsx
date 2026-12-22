import { useState } from 'react';
import { useAuth } from '@/auth';
import { useNavigate, useParams } from '@tanstack/react-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Check } from 'lucide-react';

import ErrorMessage from '@/components/ErrorMessage';
import PageHeader, { PageBody, SectionHeader } from '@/components/PageHeader';
import { TableSkeleton, useMinLoadingTime } from '@/components/Skeleton';
import {
  getReportLabels,
  getReportPortals,
  setReportLabel
} from '@/api/reports';
import { ApiError } from '@/api/client';
import { queryKeys } from '@/api/queryKeys';
import type { LabelKind, LabelRow } from '@/types/report';
import Select from '@/components/Select';
import { fieldClassName } from '@/components/fieldStyles';

// Saved on blur or Enter; blank clears it.
function LabelField({
  kind,
  row,
  portal
}: {
  kind: LabelKind;
  row: LabelRow;
  portal: string | undefined;
}) {
  const { teamId, projectSlug } = useParams({ strict: false });
  const { getToken } = useAuth();
  const queryClient = useQueryClient();
  const [value, setValue] = useState(row.label ?? '');
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save() {
    const label = value.trim();
    setValue(label);
    if (label === (row.label ?? '')) {
      return;
    }
    setError(null);
    try {
      const token = await getToken();
      if (!token) {
        return;
      }
      await setReportLabel(token, teamId!, projectSlug!, {
        portal,
        kind,
        raw: row.raw,
        label: label || null
      });
      // Every view: a portal's falls back to the project's labels.
      await queryClient.invalidateQueries({
        queryKey: ['teams', teamId, projectSlug, 'reports', 'labels']
      });
      setSaved(true);
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : "Couldn't save the label. Please try again."
      );
    }
  }

  return (
    <div>
      <div className="flex items-center gap-2">
        <input
          aria-label={`Label for ${row.raw}`}
          value={value}
          // In a portal's view, blank falls back to the project's label.
          placeholder={row.projectLabel ?? 'Same as recorded'}
          maxLength={200}
          onChange={(e) => {
            setValue(e.target.value);
            setSaved(false);
          }}
          onBlur={save}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.currentTarget.blur();
            }
          }}
          className={fieldClassName('sm', 'w-full')}
        />
        <span className="w-4 shrink-0 text-text-muted" aria-live="polite">
          {saved && <Check size={14} aria-label="Saved" />}
        </span>
      </div>
      {error && <p className="mt-1 text-xs text-danger">{error}</p>}
    </div>
  );
}

function LabelTable({
  kind,
  rows,
  rawHeading,
  portal
}: {
  kind: LabelKind;
  rows: LabelRow[];
  rawHeading: string;
  portal: { id: string; name: string } | undefined;
}) {
  const th = 'px-4 py-3 text-left text-xs font-medium text-text-muted';
  return (
    <div className="card overflow-hidden">
      <table className="w-full table-fixed">
        <thead>
          <tr className="border-b border-border">
            <th className={th}>{rawHeading}</th>
            <th className={th}>
              {portal
                ? `Shown in ${portal.name}'s reports as`
                : 'Shown in reports as'}
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr
              key={row.raw}
              className="border-b border-border align-top last:border-0"
            >
              <td className="px-4 py-3">
                <p className="break-words font-mono text-xs text-text-secondary">
                  {row.raw}
                </p>
                {!row.seen && (
                  <p className="mt-1 text-xs text-text-muted">
                    Not seen in the last 90 days
                  </p>
                )}
              </td>
              <td className="px-4 py-2">
                {/* Keyed so typed text resets when the view switches. */}
                <LabelField
                  key={portal?.id ?? 'project'}
                  kind={kind}
                  row={row}
                  portal={portal?.id}
                />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export default function ReportLabelsPage() {
  const { teamId, projectSlug } = useParams({ strict: false });
  const { getToken } = useAuth();
  const navigate = useNavigate();

  const [portalId, setPortalId] = useState('');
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
  const portals = portalsQuery.data ?? [];
  const portal = portals.find((p) => p.id === portalId);

  const labelsQuery = useQuery({
    queryKey: queryKeys.reportLabels(teamId!, projectSlug!, portal?.id),
    queryFn: async ({ signal }) => {
      const token = await getToken();
      if (!token) {
        throw new Error('Not authenticated');
      }
      return getReportLabels(token, teamId!, projectSlug!, {
        portal: portal?.id,
        signal
      });
    },
    enabled: !!teamId && !!projectSlug
  });
  const showSkeleton = useMinLoadingTime(labelsQuery.isPending);
  const data = labelsQuery.data;

  return (
    <>
      <PageHeader
        breadcrumbs={[
          {
            label: 'Reports',
            onClick: () =>
              navigate({
                to: '/$teamId/$projectSlug/reports',
                params: { teamId: teamId!, projectSlug: projectSlug! }
              })
          },
          { label: 'Labels' }
        ]}
        title="Labels"
        subtitle="Names a reader understands for workflows and error reasons. Reports already generated keep the names they were made with."
        toolbar={
          portals.length > 0 ? (
            <div className="flex items-center gap-3">
              <label
                htmlFor="labels-for"
                className="text-sm text-text-secondary"
              >
                Names for
              </label>
              <Select
                id="labels-for"
                value={portalId}
                onChange={(e) => setPortalId(e.target.value)}
                size="sm"
              >
                <option value="">Every report</option>
                {portals.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} portal
                  </option>
                ))}
              </Select>
              {portal && (
                <span className="text-xs text-text-muted">
                  Used in {portal.name}'s reports instead of the names for every
                  report. Leave one blank to use those.
                </span>
              )}
            </div>
          ) : undefined
        }
      />
      <PageBody>
        {labelsQuery.isError ? (
          <ErrorMessage message="Couldn't load labels." variant="banner" />
        ) : showSkeleton || !data ? (
          <TableSkeleton columns={2} />
        ) : (
          <>
            <section className="space-y-3">
              <SectionHeader
                title="Workflows"
                subtitle="Every workflow that ran in the last 90 days."
              />
              {data.workflows.length > 0 ? (
                <LabelTable
                  kind="workflow"
                  rows={data.workflows}
                  rawHeading="Workflow"
                  portal={portal}
                />
              ) : (
                <p className="text-sm text-text-muted">
                  No workflows have run in the last 90 days.
                </p>
              )}
            </section>
            <section className="space-y-3">
              <SectionHeader
                title="Error and warning reasons"
                subtitle="Every reason a trace failed or warned in the last 90 days."
              />
              {data.reasons.length > 0 ? (
                <LabelTable
                  kind="reason"
                  rows={data.reasons}
                  rawHeading="Reason"
                  portal={portal}
                />
              ) : (
                <p className="text-sm text-text-muted">
                  No traces have failed or warned in the last 90 days.
                </p>
              )}
            </section>
          </>
        )}
      </PageBody>
    </>
  );
}
