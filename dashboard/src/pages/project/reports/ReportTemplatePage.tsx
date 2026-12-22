import { useEffect, useState } from 'react';
import { useAuth } from '@/auth';
import { useNavigate, useParams, useSearch } from '@tanstack/react-router';
import {
  useInfiniteQuery,
  useQuery,
  useQueryClient
} from '@tanstack/react-query';
import { ChevronRight, Copy, FilePlus2, Plus, Trash2, X } from 'lucide-react';

import Badge from '@/components/Badge';
import Button from '@/components/Button';
import DeleteModal from '@/components/DeleteModal';
import JsonEditor from '@/components/JsonEditor';
import BlocksEditor from '@/components/reports/BlocksEditor';
import RecordsEditor from '@/components/reports/RecordsEditor';
import {
  diffDefinitions,
  sameDefinition,
  summarizeDiff,
  withoutRecords
} from '@/utils/reportTemplate';
import { formatRelativeTime } from '@/utils/format';
import { getRecordSets } from '@/api/records';
import { useRecordsFeature } from '@/hooks/useRecordsFeature';
import ErrorMessage from '@/components/ErrorMessage';
import FormField from '@/components/FormField';
import PageHeader, {
  PageBody,
  PageHeaderButton,
  SectionHeader
} from '@/components/PageHeader';
import Radio from '@/components/Radio';
import Select from '@/components/Select';
import SelectField from '@/components/SelectField';
import SettingsSection from '@/components/SettingsSection';
import Skeleton, { useMinLoadingTime } from '@/components/Skeleton';
import ReportHistoryTable from '@/components/reports/ReportHistoryTable';
import {
  deleteReportTemplate,
  getReportPortals,
  getRetainedReports,
  duplicateReportTemplate,
  generateReport,
  getReportTemplate,
  getReportTemplateVersions,
  getReports,
  updateReportTemplate
} from '@/api/reports';
import { ApiError } from '@/api/client';
import { getTeamMembers } from '@/api/teams';
import { useReportsFeature } from '@/hooks/useReportsFeature';
import { isNotFound, useTemplateVersion } from '@/hooks/useTemplateVersion';
import { useTeam } from '@/contexts/TeamContext';
import type { TeamMember } from '@/types/member';
import { queryKeys } from '@/api/queryKeys';
import {
  AGGREGATE_LABELS,
  describeAudience,
  describeSchedule,
  formatDay,
  isSchedulable,
  RETENTION_LABELS,
  fromThresholdInput,
  pendingRefetch,
  thresholdUnit,
  toThresholdInput
} from '@/utils/reportFormat';
import type {
  Block,
  Filter,
  Period,
  ReportPortal,
  ReportRecipients,
  ReportTemplate,
  ReportTemplateVersion,
  Retention,
  Series,
  TemplateDefinition
} from '@/types/report';
import { fieldClassName } from '@/components/fieldStyles';

const inputClass = fieldClassName();

// --- Scope filters ---

function FiltersEditor({
  filters,
  onChange
}: {
  filters: Filter[];
  onChange: (filters: Filter[]) => void;
}) {
  function update(i: number, filter: Filter) {
    onChange(filters.map((f, j) => (j === i ? filter : f)));
  }
  return (
    <div className="space-y-2">
      {filters.length === 0 && (
        <p className="text-sm text-text-muted">
          Every workflow in every environment.
        </p>
      )}
      {filters.map((filter, i) => (
        <div key={i} className="flex items-center gap-2">
          <Select
            aria-label="Filter field"
            value={filter.field}
            onChange={(e) =>
              update(
                i,
                e.target.value === 'environment'
                  ? { field: 'environment', op: 'is', value: filter.value }
                  : { field: 'name', op: 'is', value: filter.value }
              )
            }
          >
            <option value="name">Workflow</option>
            <option value="environment">Environment</option>
          </Select>
          <Select
            aria-label="Filter operator"
            value={filter.op}
            disabled={filter.field === 'environment'}
            onChange={(e) =>
              update(i, {
                field: 'name',
                op: e.target.value as 'is' | 'contains',
                value: filter.value
              })
            }
          >
            <option value="is">is</option>
            {filter.field === 'name' && (
              <option value="contains">contains</option>
            )}
          </Select>
          <input
            aria-label="Filter value"
            value={filter.value}
            onChange={(e) => update(i, { ...filter, value: e.target.value })}
            placeholder={
              filter.field === 'environment' ? 'Production' : 'Workflow name'
            }
            className={`${inputClass} min-w-0 flex-1`}
          />
          <button
            aria-label="Remove filter"
            onClick={() => onChange(filters.filter((_, j) => j !== i))}
            className="rounded-control p-2 text-text-muted hover:bg-bg-elevated hover:text-text-primary"
          >
            <X size={14} />
          </button>
        </div>
      ))}
      <button
        onClick={() =>
          onChange([...filters, { field: 'name', op: 'is', value: '' }])
        }
        className="flex items-center gap-1.5 text-sm text-text-secondary hover:text-text-primary"
      >
        <Plus size={14} />
        Add filter
      </button>
    </div>
  );
}

// --- Period ---

// Checked here because the API answers a malformed definition with only "Bad request".
function periodProblem(period: Period): string | null {
  if (period.kind === 'last_n_days') {
    return Number.isInteger(period.days) &&
      period.days >= 1 &&
      period.days <= 366
      ? null
      : 'Choose between 1 and 366 days.';
  }
  if (period.kind === 'custom') {
    if (!period.start || !period.end) {
      return 'Choose both dates.';
    }
    if (period.start > period.end) {
      return 'The period must end after it starts.';
    }
  }
  return null;
}

function PeriodEditor({
  period,
  onChange
}: {
  period: Period;
  onChange: (period: Period) => void;
}) {
  const today = new Date().toISOString().slice(0, 10);
  const problem = periodProblem(period);
  return (
    <div className="space-y-1.5">
      <div className="grid gap-5 sm:grid-cols-2">
        <SelectField
          id="report-period"
          label="Period"
          value={period.kind}
          onChange={(e) => {
            const kind = e.target.value as Period['kind'];
            if (kind === 'last_n_days') {
              onChange({ kind, days: 30 });
            } else if (kind === 'custom') {
              onChange({ kind, start: today, end: today });
            } else {
              onChange({ kind });
            }
          }}
        >
          <option value="previous_week">
            Previous week (Monday to Sunday)
          </option>
          <option value="previous_month">Previous month</option>
          <option value="this_week">This week so far</option>
          <option value="this_month">This month so far</option>
          <option value="last_n_days">Last N days</option>
          <option value="custom">Custom dates</option>
        </SelectField>
        {period.kind === 'last_n_days' && (
          <FormField
            id="report-period-days"
            label="Days"
            type="number"
            min={1}
            max={366}
            value={period.days}
            onChange={(e) =>
              onChange({ kind: 'last_n_days', days: Number(e.target.value) })
            }
          />
        )}
        {period.kind === 'custom' && (
          <div className="grid grid-cols-2 gap-3">
            <FormField
              id="report-period-start"
              label="From"
              type="date"
              value={period.start}
              onChange={(e) => onChange({ ...period, start: e.target.value })}
            />
            <FormField
              id="report-period-end"
              label="To"
              type="date"
              value={period.end}
              onChange={(e) => onChange({ ...period, end: e.target.value })}
            />
          </div>
        )}
      </div>
      {problem && <ErrorMessage message={problem} />}
    </div>
  );
}

// --- Audience ---

// Team only, chosen portals, or every portal (including later ones). Each
// portal gets its own report.
function AudienceEditor({
  portals,
  chosen,
  allPortals,
  onChange
}: {
  portals: ReportPortal[];
  chosen: string[];
  allPortals: boolean;
  onChange: (next: { portals?: string[]; allPortals?: boolean }) => void;
}) {
  const mode = allPortals ? 'all' : chosen.length > 0 ? 'chosen' : 'team';
  const option = (
    value: typeof mode,
    label: string,
    next: { portals?: string[]; allPortals?: boolean }
  ) => (
    <Radio
      name="template-audience"
      checked={mode === value}
      onChange={() => onChange(next)}
    >
      {label}
    </Radio>
  );
  return (
    <fieldset className="space-y-2">
      <legend className="mb-1.5 text-sm font-medium text-text-secondary">
        For
      </legend>
      {option('team', 'The team only', { portals: [], allPortals: false })}
      {portals.length > 0 && (
        <>
          {option('chosen', 'Chosen portals', {
            portals: chosen.length > 0 ? chosen : [portals[0].id],
            allPortals: false
          })}
          {mode === 'chosen' && (
            <div className="ml-6 grid gap-1.5 sm:grid-cols-2">
              {portals.map((portal) => (
                <label
                  key={portal.id}
                  className="flex items-center gap-2 text-sm text-text-primary"
                >
                  <input
                    type="checkbox"
                    checked={chosen.includes(portal.id)}
                    onChange={(e) =>
                      onChange({
                        portals: e.target.checked
                          ? [...chosen, portal.id]
                          : chosen.filter((id) => id !== portal.id)
                      })
                    }
                  />
                  {portal.name}
                </label>
              ))}
            </div>
          )}
          {option('all', 'Every portal, including ones added later', {
            portals: [],
            allPortals: true
          })}
        </>
      )}
      <p className="text-xs text-text-muted">
        {mode === 'team'
          ? 'Reports are seen by team members only.'
          : 'Each portal gets its own report from now on, with its filter, branding and labels, in its Reports tab. Reports already generated stay where they are.'}
      </p>
    </fieldset>
  );
}

// --- Schedule ---

function ScheduleEditor({
  period,
  scheduled,
  allowed,
  recipients,
  audience,
  portalCount,
  members,
  onChange
}: {
  period: Period;
  scheduled: boolean;
  allowed: boolean;
  recipients: ReportRecipients;
  audience: string | null;
  portalCount: number;
  members: TeamMember[];
  onChange: (next: {
    scheduled?: boolean;
    recipients?: ReportRecipients;
  }) => void;
}) {
  const schedulable = isSchedulable(period);
  const cadence = describeSchedule(period);
  const toggleMember = (id: string, on: boolean) =>
    onChange({
      recipients: {
        ...recipients,
        teamMembers: on
          ? [...recipients.teamMembers, id]
          : recipients.teamMembers.filter((m) => m !== id)
      }
    });
  // Includes chosen people who have since left the team.
  const nobody =
    !members.some((m) => recipients.teamMembers.includes(m.id)) &&
    !(audience && recipients.portalMembers);
  return (
    <div className="space-y-3">
      <label className="flex items-center gap-2 text-sm font-medium text-text-secondary">
        <input
          type="checkbox"
          checked={scheduled}
          // Can still be turned off by a team without scheduling.
          disabled={!schedulable || (!allowed && !scheduled)}
          onChange={(e) => onChange({ scheduled: e.target.checked })}
        />
        Send on a schedule
      </label>
      <p className="text-xs text-text-muted">
        {!allowed
          ? scheduled
            ? "Paused: your team doesn't have scheduled reports."
            : "Your team doesn't have scheduled reports."
          : schedulable
            ? cadence
            : 'Only templates for the previous week or previous month can be sent on a schedule.'}
      </p>
      {scheduled && (
        <fieldset className="space-y-2 rounded-control border border-border p-3">
          <legend className="px-1 text-sm font-medium text-text-secondary">
            Email it to
          </legend>
          {audience && (
            <label className="flex items-center gap-2 text-sm text-text-primary">
              <input
                type="checkbox"
                checked={recipients.portalMembers}
                onChange={(e) =>
                  onChange({
                    recipients: {
                      ...recipients,
                      portalMembers: e.target.checked
                    }
                  })
                }
              />
              {portalCount === 1
                ? `Everyone invited to the ${audience} portal`
                : `Everyone invited to each portal (${audience}), sent their own portal's report`}
            </label>
          )}
          {audience && members.length > 0 && (
            <p className="text-xs text-text-muted">
              Your team can still view every report. Tick anyone below to email
              them too.
            </p>
          )}
          {members.map((member) => (
            <label
              key={member.id}
              className="flex items-center gap-2 text-sm text-text-primary"
            >
              <input
                type="checkbox"
                checked={recipients.teamMembers.includes(member.id)}
                onChange={(e) => toggleMember(member.id, e.target.checked)}
              />
              {[member.firstName, member.lastName].filter(Boolean).join(' ') ||
                member.email}
              <span className="text-text-muted">{member.email}</span>
            </label>
          ))}
          {nobody && (
            <p className="text-xs text-text-muted">
              Nobody is emailed. Reports still appear in the history
              {audience ? " and each portal's Reports tab" : ''}.
            </p>
          )}
        </fieldset>
      )}
    </div>
  );
}

// --- Thresholds ---

// KPI tiles and table columns, which a threshold can flag.
type SeriesRef = {
  block: number;
  index: number;
  blockTitle: string;
  series: Series;
};

function thresholdSeries(blocks: Block[]): SeriesRef[] {
  return blocks.flatMap((block, b): SeriesRef[] => {
    if (block.type === 'kpis') {
      return block.tiles.map((tile, i) => ({
        block: b,
        index: i,
        blockTitle: block.title ?? 'Headline figures',
        series: tile.series
      }));
    }
    if (block.type === 'table') {
      return block.query.series.map((series, i) => ({
        block: b,
        index: i,
        blockTitle: block.title,
        series
      }));
    }
    return [];
  });
}

function withSeries(
  definition: TemplateDefinition,
  ref: { block: number; index: number },
  series: Series
): TemplateDefinition {
  return {
    ...definition,
    blocks: definition.blocks.map((block, b) => {
      if (b !== ref.block) {
        return block;
      }
      if (block.type === 'kpis') {
        return {
          ...block,
          tiles: block.tiles.map((t, i) =>
            i === ref.index ? { ...t, series } : t
          )
        };
      }
      if (block.type === 'table') {
        return {
          ...block,
          query: {
            ...block.query,
            series: block.query.series.map((s, i) =>
              i === ref.index ? series : s
            )
          }
        };
      }
      return block;
    })
  };
}

function ThresholdInput({
  label,
  aggregate,
  value,
  onChange
}: {
  label: string;
  aggregate: Series['aggregate'];
  value: number | undefined;
  onChange: (value: number | undefined) => void;
}) {
  // Kept as typed, so "0." or an empty field don't jump.
  const [text, setText] = useState(toThresholdInput(aggregate, value));
  const unit = thresholdUnit(aggregate);
  return (
    <label className="flex items-center gap-1.5">
      <span className="sr-only">{label}</span>
      <input
        aria-label={label}
        inputMode="decimal"
        value={text}
        placeholder="–"
        onChange={(e) => {
          setText(e.target.value);
          onChange(fromThresholdInput(aggregate, e.target.value));
        }}
        className={`${inputClass} w-24 text-right`}
      />
      <span className="w-3 text-xs text-text-muted">{unit}</span>
    </label>
  );
}

function ThresholdsEditor({
  definition,
  onChange
}: {
  definition: TemplateDefinition;
  onChange: (definition: TemplateDefinition) => void;
}) {
  const refs = thresholdSeries(definition.blocks);
  if (refs.length === 0) {
    return (
      <p className="text-sm text-text-muted">
        This template has no figures a threshold can flag.
      </p>
    );
  }
  const th = 'px-3 py-2 text-left label-mono text-text-muted';
  return (
    <div className="overflow-hidden rounded-surface border border-border">
      <table className="w-full">
        <thead>
          <tr className="border-b border-border">
            <th className={th}>Figure</th>
            <th className={th}>Flag when</th>
            <th className={th}>Warning at</th>
            <th className={th}>Critical at</th>
          </tr>
        </thead>
        <tbody>
          {refs.map((ref) => {
            const { series } = ref;
            const t = series.thresholds;
            const name = series.label ?? AGGREGATE_LABELS[series.aggregate];
            const set = (next: Partial<NonNullable<Series['thresholds']>>) => {
              const merged = {
                direction: t?.direction ?? 'above',
                warn: t?.warn,
                critical: t?.critical,
                ...next
              };
              const thresholds =
                merged.warn === undefined && merged.critical === undefined
                  ? undefined
                  : merged;
              onChange(withSeries(definition, ref, { ...series, thresholds }));
            };
            return (
              <tr
                key={`${ref.block}-${ref.index}`}
                className="border-b border-border last:border-0"
              >
                <td className="px-3 py-2 text-sm">
                  <span className="text-text-primary">{name}</span>
                  <span className="block text-xs text-text-muted">
                    {ref.blockTitle}
                  </span>
                </td>
                <td className="px-3 py-2">
                  <Select
                    aria-label={`${name} direction`}
                    value={t?.direction ?? 'above'}
                    onChange={(e) =>
                      set({ direction: e.target.value as 'above' | 'below' })
                    }
                  >
                    <option value="above">At or above</option>
                    <option value="below">At or below</option>
                  </Select>
                </td>
                <td className="px-3 py-2">
                  <ThresholdInput
                    label={`${name} warning`}
                    aggregate={series.aggregate}
                    value={t?.warn}
                    onChange={(warn) => set({ warn })}
                  />
                </td>
                <td className="px-3 py-2">
                  <ThresholdInput
                    label={`${name} critical`}
                    aggregate={series.aggregate}
                    value={t?.critical}
                    onChange={(critical) => set({ critical })}
                  />
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

// --- Delete ---

function RecordsHint({
  hasRecordSets,
  onOpenRecords
}: {
  hasRecordSets: boolean;
  onOpenRecords: () => void;
}) {
  const records = (
    <button
      type="button"
      onClick={onOpenRecords}
      className="underline hover:text-text-primary"
    >
      Records
    </button>
  );
  return (
    <p className="text-xs text-text-muted">
      {hasRecordSets ? (
        <>
          Each record set comes with the report as a CSV of every matching
          record, and the report shows its counts and totals. Or start from{' '}
          {records} and choose Add to a report.
        </>
      ) : (
        <>
          To issue records with this report, first set up a record set under{' '}
          {records}.
        </>
      )}
    </p>
  );
}

// Reports are kept unless an admin deletes them too; deleted ones stay on
// record so they still verify.
function DeleteTemplateModal({
  template,
  onClose,
  onDeleted
}: {
  template: ReportTemplate;
  onClose: () => void;
  onDeleted: () => Promise<void>;
}) {
  const { teamId, projectSlug } = useParams({ strict: false }) as {
    teamId: string;
    projectSlug: string;
  };
  const { getToken } = useAuth();
  const { myRole } = useTeam();
  const [deleteReports, setDeleteReports] = useState(false);
  const retainedQuery = useQuery({
    queryKey: queryKeys.retainedReports(
      teamId,
      projectSlug,
      undefined,
      template.id
    ),
    queryFn: async ({ signal }) => {
      const token = await getToken();
      if (!token) {
        throw new Error('Not authenticated');
      }
      return getRetainedReports(token, teamId, projectSlug, {
        templateId: template.id,
        signal
      });
    }
  });
  const retained = retainedQuery.data;
  const count = retained?.count ?? 0;
  const reports = count === 1 ? '1 report' : `${count} reports`;
  const until = retained?.keptForever
    ? 'at least one is kept forever'
    : retained?.latestExpiry
      ? `the last until ${formatDay(retained.latestExpiry)}`
      : null;
  const canDeleteReports = myRole === 'owner' || myRole === 'admin';

  return (
    <DeleteModal
      title="Delete template"
      description={
        <>
          {count === 0 ? (
            <span className="block">It has no reports still kept.</span>
          ) : deleteReports ? (
            <span className="block">Its {reports} will be deleted too.</span>
          ) : (
            <span className="block">
              Its {reports} {count === 1 ? 'stays' : 'stay'} available
              {until ? ` (${until})` : ''}, in this project's history and any
              portal they were made for.
            </span>
          )}
          {count > 0 && canDeleteReports && (
            <label className="mt-3 flex items-start gap-2 text-sm text-text-primary">
              <input
                type="checkbox"
                className="mt-0.5"
                checked={deleteReports}
                onChange={(e) => setDeleteReports(e.target.checked)}
              />
              <span>
                Also delete its {reports}. They can no longer be viewed or
                downloaded, but copies already shared can still be checked on
                the verify page.
              </span>
            </label>
          )}
          <span className="mt-3 block">
            Type <strong>{template.name}</strong> to confirm.
          </span>
        </>
      }
      confirmText={template.name}
      onClose={onClose}
      onConfirm={async () => {
        const token = await getToken();
        if (!token) {
          return;
        }
        await deleteReportTemplate(token, teamId, projectSlug, template.id, {
          deleteReports
        });
        await onDeleted();
      }}
    />
  );
}

// --- Version history ---

// Rows don't open while there are unsaved changes, which leaving would lose.
function VersionHistory({
  versions,
  previousDefinition,
  more,
  loadingMore,
  onShowOlder,
  disabled,
  onOpen
}: {
  versions: ReportTemplateVersion[];
  previousDefinition: TemplateDefinition | null;
  more: boolean;
  loadingMore: boolean;
  onShowOlder: () => void;
  disabled: boolean;
  onOpen: (version: number) => void;
}) {
  return (
    <section className="space-y-3">
      <SectionHeader
        title="History"
        subtitle="Every saved change to what this template reports. Each report keeps the version it was generated from."
      />
      <ul className="card divide-y divide-border">
        {versions.map((v, i) => {
          const before =
            versions[i + 1]?.definition ??
            (v.version > 1 ? previousDefinition : null);
          return (
            <li key={v.version}>
              <button
                type="button"
                onClick={() => onOpen(v.version)}
                disabled={disabled}
                title={disabled ? 'Save your changes first' : undefined}
                className="flex w-full items-center gap-3 px-4 py-3 text-left enabled:hover:bg-bg-elevated/50 disabled:cursor-not-allowed disabled:opacity-60"
              >
                <span className="w-8 shrink-0 font-mono text-sm text-text-primary">
                  v{v.version}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="flex items-center gap-2 text-sm text-text-primary">
                    {before
                      ? summarizeDiff(diffDefinitions(before, v.definition))
                      : 'Created'}
                    {v.current && <Badge label="Current" variant="success" />}
                  </span>
                  <span className="block text-xs text-text-muted">
                    {v.createdByName ?? 'A former team member'} ·{' '}
                    {formatRelativeTime(v.dateCreated)}
                  </span>
                </span>
                <span className="shrink-0 text-xs text-text-muted">
                  {v.reportCount === 1
                    ? '1 report'
                    : `${v.reportCount} reports`}
                </span>
                <ChevronRight size={14} className="shrink-0 text-text-muted" />
              </button>
            </li>
          );
        })}
      </ul>
      {more && (
        <Button
          size="sm"
          variant="secondary"
          onClick={onShowOlder}
          loading={loadingMore}
        >
          Show older versions
        </Button>
      )}
    </section>
  );
}

// --- Page ---

// ?restore=3: open with version 3's definition in the editor, unsaved.
export type TemplateSearch = { restore?: number };

export function validateTemplateSearch(
  search: Record<string, unknown>
): TemplateSearch {
  const restore = Number(search.restore);
  return Number.isInteger(restore) && restore > 0 ? { restore } : {};
}

function TemplateSkeleton() {
  return (
    <div className="max-w-4xl space-y-6">
      <Skeleton className="h-40 w-full" />
      <Skeleton className="h-64 w-full" />
    </div>
  );
}

type Draft = {
  name: string;
  description: string;
  retention: Retention;
  // None means team-only.
  portals: string[];
  allPortals: boolean;
  scheduled: boolean;
  recipients: ReportRecipients;
  definition: TemplateDefinition;
};

function draftFrom(template: ReportTemplate): Draft {
  return {
    name: template.name,
    description: template.description ?? '',
    retention: template.retention,
    portals: template.allPortals ? [] : template.portals.map((p) => p.id),
    allPortals: template.allPortals,
    scheduled: template.scheduled,
    recipients: {
      portalMembers: template.recipients.portalMembers ?? false,
      teamMembers: template.recipients.teamMembers ?? []
    },
    definition: template.definition
  };
}

export default function ReportTemplatePage() {
  const { teamId, projectSlug, templateId } = useParams({ strict: false }) as {
    teamId: string;
    projectSlug: string;
    templateId: string;
  };
  const { getToken } = useAuth();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const feature = useReportsFeature();

  // Keyed to the saved template, so any save resets the draft.
  const [edits, setEdits] = useState<{ base: string; draft: Draft } | null>(
    null
  );
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [generating, setGenerating] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [duplicating, setDuplicating] = useState(false);
  const [blocksValid, setBlocksValid] = useState(true);
  const [blocksAsJson, setBlocksAsJson] = useState(false);

  const templateQuery = useQuery({
    queryKey: queryKeys.reportTemplate(teamId, projectSlug, templateId),
    queryFn: async ({ signal }) => {
      const token = await getToken();
      if (!token) {
        throw new Error('Not authenticated');
      }
      return getReportTemplate(token, teamId, projectSlug, templateId, signal);
    }
  });

  const portalsQuery = useQuery({
    queryKey: queryKeys.reportPortals(teamId, projectSlug),
    queryFn: async ({ signal }) => {
      const token = await getToken();
      if (!token) {
        throw new Error('Not authenticated');
      }
      return getReportPortals(token, teamId, projectSlug, signal);
    }
  });

  const records = useRecordsFeature();
  const recordSetsQuery = useQuery({
    queryKey: queryKeys.recordSets(teamId, projectSlug),
    queryFn: async ({ signal }) => {
      const token = await getToken();
      if (!token) {
        throw new Error('Not authenticated');
      }
      return getRecordSets(token, teamId, projectSlug, signal);
    },
    enabled: records.enabled
  });

  // Members only, not pending invitees.
  const membersQuery = useQuery({
    queryKey: queryKeys.teamMembers(teamId),
    queryFn: async ({ signal }) => {
      const token = await getToken();
      if (!token) {
        throw new Error('Not authenticated');
      }
      return getTeamMembers(token, teamId, signal);
    },
    select: (members) => members.filter((m) => m.status === 'active')
  });

  const reportsQuery = useQuery({
    queryKey: queryKeys.reports(teamId, projectSlug, templateId),
    queryFn: async ({ signal }) => {
      const token = await getToken();
      if (!token) {
        throw new Error('Not authenticated');
      }
      return getReports(token, teamId, projectSlug, { templateId, signal });
    },
    refetchInterval: (query) => pendingRefetch(query.state.data)
  });

  const versionsQuery = useInfiniteQuery({
    queryKey: queryKeys.reportTemplateVersions(teamId, projectSlug, templateId),
    queryFn: async ({ pageParam, signal }) => {
      const token = await getToken();
      if (!token) {
        throw new Error('Not authenticated');
      }
      return getReportTemplateVersions(token, teamId, projectSlug, templateId, {
        before: pageParam ?? undefined,
        signal
      });
    },
    initialPageParam: null as number | null,
    getNextPageParam: (last) => last.next
  });
  const versionPages = versionsQuery.data?.pages ?? [];
  const versions = versionPages.flatMap((p) => p.versions);

  const template = templateQuery.data;

  // ?restore=N loads version N into the draft, then drops from the URL so a
  // reload doesn't overwrite later edits.
  const search = useSearch({ strict: false }) as TemplateSearch;
  const restoreQuery = useTemplateVersion(templateId, search.restore ?? null);
  const [applied, setApplied] = useState<number | undefined>(undefined);
  const [restored, setRestored] = useState<{
    version: number;
    outcome: 'loaded' | 'same' | 'missing' | 'failed';
  } | null>(null);
  if (search.restore !== applied) {
    if (search.restore === undefined) {
      setApplied(undefined);
    } else if (template && (restoreQuery.data || restoreQuery.isError)) {
      const version = restoreQuery.data;
      if (!version) {
        setRestored({
          version: search.restore,
          outcome: isNotFound(restoreQuery.error) ? 'missing' : 'failed'
        });
      } else if (sameDefinition(version.definition, template.definition)) {
        setRestored({ version: version.version, outcome: 'same' });
      } else {
        const saved = draftFrom(template);
        const { period } = version.definition;
        setEdits({
          base: template.dateUpdated,
          draft: {
            ...saved,
            definition: version.definition,
            scheduled: saved.scheduled && isSchedulable(period)
          }
        });
        setRestored({ version: version.version, outcome: 'loaded' });
        setSaved(false);
      }
      setApplied(search.restore);
    }
  }
  useEffect(() => {
    if (search.restore !== undefined && applied === search.restore) {
      navigate({
        to: '/$teamId/$projectSlug/reports/templates/$templateId',
        params: { teamId, projectSlug, templateId },
        search: {},
        replace: true
      });
    }
  }, [applied, search.restore, navigate, teamId, projectSlug, templateId]);

  const draft: Draft | null = !template
    ? null
    : edits?.base === template.dateUpdated
      ? edits.draft
      : draftFrom(template);

  const dirty =
    !!template &&
    !!draft &&
    (draft.name !== template.name ||
      draft.description !== (template.description ?? '') ||
      draft.retention !== template.retention ||
      draft.allPortals !== template.allPortals ||
      (!draft.allPortals &&
        [...draft.portals].sort().join() !==
          template.portals
            .map((p) => p.id)
            .sort()
            .join()) ||
      draft.scheduled !== template.scheduled ||
      JSON.stringify(draft.recipients) !==
        JSON.stringify({
          portalMembers: template.recipients.portalMembers ?? false,
          teamMembers: template.recipients.teamMembers ?? []
        }) ||
      JSON.stringify(draft.definition) !== JSON.stringify(template.definition));

  const showSkeleton = useMinLoadingTime(templateQuery.isPending);

  function edit(next: Partial<Draft>) {
    if (!template || !draft) {
      return;
    }
    setEdits({ base: template.dateUpdated, draft: { ...draft, ...next } });
    setSaved(false);
    if (restored && restored.outcome !== 'loaded') {
      setRestored(null);
    }
  }

  function invalidateLists() {
    return queryClient.invalidateQueries({
      queryKey: ['teams', teamId, projectSlug, 'reports']
    });
  }

  async function handleSave() {
    if (!draft) {
      return;
    }
    setSaving(true);
    setSaveError(null);
    try {
      const token = await getToken();
      if (!token) {
        return;
      }
      const updated = await updateReportTemplate(
        token,
        teamId,
        projectSlug,
        templateId,
        {
          name: draft.name,
          description: draft.description.trim() || null,
          retention: draft.retention,
          portals: draft.allPortals ? [] : draft.portals,
          allPortals: draft.allPortals,
          scheduled: draft.scheduled,
          recipients: draft.recipients,
          definition: {
            ...draft.definition,
            // Half-typed filters would only be refused.
            scope: draft.definition.scope.filter((f) => f.value.trim())
          }
        }
      );
      queryClient.setQueryData(
        queryKeys.reportTemplate(teamId, projectSlug, templateId),
        updated
      );
      await invalidateLists();
      setSaved(true);
      setRestored(null);
    } catch (err) {
      setSaveError(
        err instanceof ApiError
          ? err.message
          : 'Failed to save. Please try again.'
      );
    } finally {
      setSaving(false);
    }
  }

  async function handleGenerate() {
    setGenerating(true);
    setActionError(null);
    try {
      const token = await getToken();
      if (!token) {
        return;
      }
      await generateReport(token, teamId, projectSlug, templateId);
      await invalidateLists();
    } catch (err) {
      setActionError(
        err instanceof ApiError
          ? err.message
          : 'Failed to start the report. Please try again.'
      );
    } finally {
      setGenerating(false);
    }
  }

  async function handleDuplicate() {
    setDuplicating(true);
    setActionError(null);
    try {
      const token = await getToken();
      if (!token) {
        return;
      }
      const copy = await duplicateReportTemplate(
        token,
        teamId,
        projectSlug,
        templateId
      );
      await invalidateLists();
      navigate({
        to: '/$teamId/$projectSlug/reports/templates/$templateId',
        params: { teamId, projectSlug, templateId: copy.id }
      });
    } catch (err) {
      setActionError(
        err instanceof ApiError
          ? err.message
          : 'Failed to duplicate the template. Please try again.'
      );
    } finally {
      setDuplicating(false);
    }
  }

  const portals = portalsQuery.data ?? [];
  const audience = draft
    ? describeAudience({
        allPortals: draft.allPortals,
        portals: portals.filter((p) => draft.portals.includes(p.id))
      })
    : null;
  const portalCount = draft
    ? draft.allPortals
      ? portals.length
      : draft.portals.length
    : 0;

  const goToList = () =>
    navigate({
      to: '/$teamId/$projectSlug/reports',
      params: { teamId, projectSlug }
    });

  return (
    <>
      <PageHeader
        breadcrumbs={[
          { label: 'Reports', onClick: goToList },
          { label: template?.name ?? 'Template' }
        ]}
        title={template?.name}
        subtitle={template?.description ?? undefined}
        actions={
          template ? (
            <>
              <PageHeaderButton
                onClick={handleDuplicate}
                disabled={duplicating}
                title="A copy of this template's saved settings, for another portal"
              >
                <Copy size={13} />
                {duplicating ? 'Duplicating…' : 'Duplicate'}
              </PageHeaderButton>
              <PageHeaderButton
                onClick={handleGenerate}
                disabled={generating || dirty}
                title={dirty ? 'Save your changes first' : undefined}
              >
                <FilePlus2 size={13} />
                {generating ? 'Starting…' : 'Generate report'}
              </PageHeaderButton>
            </>
          ) : undefined
        }
      />
      <PageBody className="max-w-4xl">
        {actionError && (
          <p className="rounded-control bg-danger-muted px-3 py-2 text-sm text-danger">
            {actionError}
          </p>
        )}
        {showSkeleton || !draft || !template ? (
          templateQuery.isError ? (
            <ErrorMessage
              message="This template couldn't be loaded."
              variant="banner"
            />
          ) : (
            <TemplateSkeleton />
          )
        ) : (
          <>
            <section className="space-y-3">
              <SectionHeader
                title="Reports"
                subtitle="Every report generated from this template. Reports never change once generated."
              />
              {reportsQuery.data && reportsQuery.data.length > 0 ? (
                <ReportHistoryTable reports={reportsQuery.data} showVersion />
              ) : (
                <p className="text-sm text-text-muted">
                  No reports yet. Generate one to see how this template reads.
                </p>
              )}
            </section>

            <div className="space-y-6">
              <SettingsSection
                title="Settings"
                subtitle="Changes apply to reports generated from now on."
                actions={
                  <>
                    <Button
                      size="sm"
                      onClick={handleSave}
                      loading={saving}
                      disabled={
                        !dirty ||
                        !blocksValid ||
                        !draft.name.trim() ||
                        !!periodProblem(draft.definition.period)
                      }
                    >
                      Save changes
                    </Button>
                    {saved && !dirty && (
                      <span className="text-sm text-success">Saved</span>
                    )}
                    {saveError && <ErrorMessage message={saveError} />}
                  </>
                }
              >
                {restored && restored.outcome !== 'loaded' && (
                  <p className="mb-6 rounded-control bg-info-muted px-3 py-2 text-sm text-info">
                    {restored.outcome === 'same'
                      ? `Version ${restored.version} reports the same as the current version, so there's nothing to load.`
                      : restored.outcome === 'missing'
                        ? `This template has no version ${restored.version} to load.`
                        : `Version ${restored.version} couldn't be loaded. Open it from History to try again.`}{' '}
                    <button
                      type="button"
                      onClick={() => setRestored(null)}
                      className="underline"
                    >
                      Dismiss
                    </button>
                  </p>
                )}
                {restored?.outcome === 'loaded' && dirty && (
                  <p className="mb-6 rounded-control bg-info-muted px-3 py-2 text-sm text-info">
                    What version {restored.version} reported (its period, runs
                    included, blocks and records) is loaded below. Save changes
                    to make it the current version, or{' '}
                    <button
                      type="button"
                      onClick={() => {
                        setEdits(null);
                        setRestored(null);
                      }}
                      className="underline"
                    >
                      discard them
                    </button>
                    .
                  </p>
                )}
                {/* Keyed so inputs holding their own text reset on save or restore. */}
                <fieldset
                  key={`${template.dateUpdated}:${restored?.outcome === 'loaded' ? restored.version : ''}`}
                  className="space-y-6"
                >
                  <FormField
                    id="template-name"
                    label="Name"
                    value={draft.name}
                    maxLength={100}
                    onChange={(e) => edit({ name: e.target.value })}
                  />
                  <FormField
                    id="template-description"
                    label="Description"
                    value={draft.description}
                    maxLength={500}
                    onChange={(e) => edit({ description: e.target.value })}
                  />
                  <AudienceEditor
                    portals={portals}
                    chosen={draft.portals}
                    allPortals={draft.allPortals}
                    onChange={(next) => edit(next)}
                  />
                  <div className="grid gap-5 sm:grid-cols-2">
                    <SelectField
                      id="template-retention"
                      label="Keep reports for"
                      value={draft.retention}
                      onChange={(e) =>
                        edit({ retention: e.target.value as Retention })
                      }
                    >
                      {Object.entries(RETENTION_LABELS).map(([key, label]) => {
                        // Past the team's longest: selectable only if already
                        // set (reports are capped at the longest anyway).
                        const retention = key as Retention;
                        const notAllowed =
                          !feature.retention.includes(retention);
                        return (
                          <option
                            key={key}
                            value={key}
                            disabled={notAllowed && key !== template.retention}
                          >
                            {label}
                            {notAllowed ? ' (not available)' : ''}
                          </option>
                        );
                      })}
                    </SelectField>
                  </div>
                  <PeriodEditor
                    period={draft.definition.period}
                    onChange={(period) =>
                      edit({
                        definition: { ...draft.definition, period },
                        // A schedule only follows weekly and monthly periods.
                        scheduled: draft.scheduled && isSchedulable(period)
                      })
                    }
                  />
                  <ScheduleEditor
                    period={draft.definition.period}
                    scheduled={draft.scheduled}
                    allowed={feature.scheduling}
                    recipients={draft.recipients}
                    audience={audience}
                    portalCount={portalCount}
                    members={membersQuery.data ?? []}
                    onChange={(next) => edit(next)}
                  />
                  <div className="space-y-2">
                    <p className="text-sm font-medium text-text-secondary">
                      Traces included
                    </p>
                    <FiltersEditor
                      filters={draft.definition.scope}
                      onChange={(scope) =>
                        edit({ definition: { ...draft.definition, scope } })
                      }
                    />
                  </div>
                  <div className="space-y-2">
                    <p className="text-sm font-medium text-text-secondary">
                      Thresholds
                    </p>
                    <p className="text-xs text-text-muted">
                      Figures past a threshold are coloured in the report and
                      listed under Needs attention.
                    </p>
                    <ThresholdsEditor
                      definition={draft.definition}
                      onChange={(definition) => edit({ definition })}
                    />
                  </div>
                  <div className="space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-sm font-medium text-text-secondary">
                        Blocks
                      </p>
                      <button
                        type="button"
                        onClick={() => setBlocksAsJson(!blocksAsJson)}
                        disabled={blocksAsJson && !blocksValid}
                        className="text-xs text-text-secondary underline hover:text-text-primary disabled:opacity-50"
                      >
                        {blocksAsJson ? 'Edit as a list' : 'Edit all as JSON'}
                      </button>
                    </div>
                    {blocksAsJson ? (
                      <JsonEditor
                        id="template-blocks"
                        label="Blocks and records"
                        hint="The report's blocks, in order, and its records, as JSON. Checked when you save."
                        rows={20}
                        value={{
                          blocks: draft.definition.blocks,
                          records: draft.definition.records ?? [],
                          includeTraces: draft.definition.includeTraces ?? false
                        }}
                        onValidChange={setBlocksValid}
                        onChange={(value) => {
                          // Omitted rather than saved empty or false.
                          const {
                            records: _records,
                            includeTraces: _traces,
                            ...rest
                          } = draft.definition;
                          edit({
                            definition: {
                              ...rest,
                              blocks: Array.isArray(value.blocks)
                                ? value.blocks
                                : [],
                              ...(Array.isArray(value.records) &&
                                value.records.length > 0 && {
                                  records: value.records
                                }),
                              ...(value.includeTraces === true && {
                                includeTraces: true
                              })
                            }
                          });
                        }}
                      />
                    ) : (
                      <BlocksEditor
                        definition={draft.definition}
                        onValidChange={setBlocksValid}
                        onChange={(definition) => edit({ definition })}
                      />
                    )}
                  </div>
                  {records.enabled && recordSetsQuery.data && !blocksAsJson && (
                    <div className="space-y-2">
                      <p className="text-sm font-medium text-text-secondary">
                        Records
                      </p>
                      <RecordsHint
                        hasRecordSets={recordSetsQuery.data.length > 0}
                        onOpenRecords={() =>
                          navigate({
                            to: '/$teamId/$projectSlug/records',
                            params: { teamId, projectSlug }
                          })
                        }
                      />
                      {recordSetsQuery.data.length > 0 && (
                        <RecordsEditor
                          definition={draft.definition}
                          recordSets={recordSetsQuery.data}
                          onChange={(definition) => edit({ definition })}
                        />
                      )}
                    </div>
                  )}
                  {/* Without the feature they still save, or can be removed. */}
                  {!records.enabled &&
                    !records.loading &&
                    !records.error &&
                    (draft.definition.records ?? []).length > 0 && (
                      <p className="text-xs text-text-muted">
                        This template&apos;s records are left out of its
                        reports: your team doesn&apos;t have records.
                        They&apos;re kept for when it&apos;s back, or you can{' '}
                        <button
                          type="button"
                          onClick={() =>
                            edit({
                              definition: withoutRecords(draft.definition)
                            })
                          }
                          className="underline hover:text-text-primary"
                        >
                          remove them
                        </button>
                        .
                      </p>
                    )}
                </fieldset>
              </SettingsSection>

              {versions.length > 0 && (
                <VersionHistory
                  versions={versions}
                  previousDefinition={
                    versionPages[versionPages.length - 1].previousDefinition
                  }
                  more={versionsQuery.hasNextPage}
                  loadingMore={versionsQuery.isFetchingNextPage}
                  onShowOlder={() => versionsQuery.fetchNextPage()}
                  disabled={dirty}
                  onOpen={(version) =>
                    navigate({
                      to: '/$teamId/$projectSlug/reports/templates/$templateId/versions/$version',
                      params: {
                        teamId,
                        projectSlug,
                        templateId,
                        version: String(version)
                      }
                    })
                  }
                />
              )}

              <SettingsSection
                title="Danger zone"
                variant="danger"
                actions={
                  <Button
                    variant="danger"
                    size="sm"
                    onClick={() => setDeleting(true)}
                  >
                    <Trash2 size={14} />
                    Delete template
                  </Button>
                }
              >
                <p className="text-sm font-medium text-text-primary">
                  Delete this template
                </p>
                <p className="mt-0.5 text-sm text-text-muted">
                  Reports already generated from it are kept.
                </p>
              </SettingsSection>
            </div>
          </>
        )}
      </PageBody>
      {deleting && template && (
        <DeleteTemplateModal
          template={template}
          onClose={() => setDeleting(false)}
          onDeleted={async () => {
            await invalidateLists();
            goToList();
          }}
        />
      )}
    </>
  );
}
