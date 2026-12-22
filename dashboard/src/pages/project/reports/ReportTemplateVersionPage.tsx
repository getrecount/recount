import { useState } from 'react';
import { useAuth } from '@/auth';
import { useNavigate, useParams } from '@tanstack/react-router';
import { useQuery } from '@tanstack/react-query';
import { RotateCcw } from 'lucide-react';

import Badge, { type BadgeVariant } from '@/components/Badge';
import ErrorMessage from '@/components/ErrorMessage';
import PageHeader, {
  PageBody,
  PageHeaderButton,
  SectionHeader
} from '@/components/PageHeader';
import Skeleton, { useMinLoadingTime } from '@/components/Skeleton';
import { Detail } from '@/components/reports/ReportDetail';
import Select from '@/components/Select';
import { getReportTemplate } from '@/api/reports';
import { isNotFound, useTemplateVersion } from '@/hooks/useTemplateVersion';
import { queryKeys } from '@/api/queryKeys';
import { formatInstant } from '@/utils/recordFormat';
import { describePeriod } from '@/utils/reportFormat';
import {
  BLOCK_LABELS,
  blockTitle,
  diffDefinitions,
  sameDefinition,
  type ItemChange,
  type ItemDiff
} from '@/utils/reportTemplate';
import type { Filter, ReportTemplateVersion } from '@/types/report';

const CHANGE_BADGES: Record<
  Exclude<ItemChange, 'same'>,
  { label: string; variant: BadgeVariant }
> = {
  added: { label: 'Added', variant: 'success' },
  removed: { label: 'Removed', variant: 'danger' },
  changed: { label: 'Changed', variant: 'warning' },
  moved: { label: 'Moved', variant: 'info' }
};

const FIELD_LABELS: Record<string, string> = {
  tiles: 'figures',
  query: 'query',
  markdown: 'text',
  text: 'text',
  kind: 'chart type',
  view: 'columns and filters',
  totals: 'totals'
};

function describeFilter(filter: Filter): string {
  return `${filter.field === 'name' ? 'Workflow' : 'Environment'} ${filter.op} ${filter.value}`;
}

function ChangeBadge({ change }: { change: ItemChange }) {
  if (change === 'same') {
    return null;
  }
  const { label, variant } = CHANGE_BADGES[change];
  return <Badge label={label} variant={variant} />;
}

function ItemRow({
  diff,
  label,
  kind,
  position
}: {
  diff: ItemDiff<unknown>;
  label: string;
  kind?: string;
  position: number | null;
}) {
  const removed = diff.change === 'removed';
  return (
    <li className="flex items-start gap-3 px-4 py-2.5">
      <span className="w-5 shrink-0 text-right font-mono text-xs leading-5 text-text-muted">
        {position ?? '–'}
      </span>
      <div className="min-w-0 flex-1">
        <p
          className={`text-sm ${removed ? 'text-text-muted line-through' : 'text-text-primary'}`}
        >
          {label}
          {kind && <span className="text-text-muted"> · {kind}</span>}
        </p>
        {diff.fields.length > 0 && (
          <p className="text-xs text-text-muted">
            Changed:{' '}
            {diff.fields
              .map((f) => FIELD_LABELS[f] ?? f.replace(/_/g, ' '))
              .join(', ')}
          </p>
        )}
      </div>
      <ChangeBadge change={diff.change} />
    </li>
  );
}

function Contents({
  version,
  compareWith
}: {
  version: ReportTemplateVersion;
  compareWith: ReportTemplateVersion | null;
}) {
  const definition = version.definition;
  // Diffed against itself when there's nothing to compare.
  const diff = diffDefinitions(
    compareWith?.definition ?? definition,
    definition
  );
  const scopeRemoved = diff.scope.removed;
  let position = 0;

  return (
    <div className="space-y-6">
      <section className="space-y-3">
        <SectionHeader title="What it reports" />
        <dl className="card grid gap-4 p-4 sm:grid-cols-2">
          <Detail
            label="Period"
            note={
              diff.period && compareWith
                ? `In version ${compareWith.version}: ${describePeriod(diff.period.from)}`
                : undefined
            }
          >
            {describePeriod(definition.period)}
          </Detail>
          <Detail label="Traces included">
            {definition.scope.length === 0 && scopeRemoved.length === 0 ? (
              'Every workflow in every environment'
            ) : (
              <ul className="space-y-0.5">
                {definition.scope.map((filter, i) => (
                  <li key={i}>
                    {describeFilter(filter)}
                    {diff.scope.added.includes(filter) && (
                      <span className="ml-2 text-xs text-success">Added</span>
                    )}
                  </li>
                ))}
                {scopeRemoved.map((filter, i) => (
                  <li key={`removed-${i}`} className="text-text-muted">
                    <span className="line-through">
                      {describeFilter(filter)}
                    </span>
                    <span className="ml-2 text-xs text-danger">Removed</span>
                  </li>
                ))}
              </ul>
            )}
          </Detail>
        </dl>
      </section>

      <section className="space-y-3">
        <SectionHeader title="Blocks" />
        <ul className="card divide-y divide-border">
          {diff.blocks.map((d) => {
            const title = blockTitle(d.item);
            return (
              <ItemRow
                key={`${d.change}-${d.item.id}`}
                diff={d}
                label={title ?? BLOCK_LABELS[d.item.type]}
                kind={title ? BLOCK_LABELS[d.item.type] : undefined}
                position={d.change === 'removed' ? null : ++position}
              />
            );
          })}
        </ul>
      </section>

      {(diff.records.length > 0 || diff.includeTraces) && (
        <section className="space-y-3">
          <SectionHeader
            title="Records"
            subtitle={
              (definition.records ?? []).length === 0
                ? 'None issued with its reports.'
                : definition.includeTraces
                  ? 'Issued as CSVs with each report, with the traces behind every record.'
                  : 'Issued as CSVs with each report.'
            }
          />
          {diff.records.length > 0 && (
            <ul className="card divide-y divide-border">
              {diff.records.map((d, i) => (
                <ItemRow
                  key={`${d.change}-${d.item.id}`}
                  diff={d}
                  label={d.item.title}
                  position={d.change === 'removed' ? null : i + 1}
                />
              ))}
            </ul>
          )}
          {diff.includeTraces && compareWith && (
            <p className="text-xs text-text-muted">
              Traces {diff.includeTraces.to ? 'added' : 'removed'} compared with
              version {compareWith.version}.
            </p>
          )}
        </section>
      )}
    </div>
  );
}

// Read-only. Loading into the editor saves as a new version: history only grows.
export default function ReportTemplateVersionPage() {
  const { teamId, projectSlug, templateId, version } = useParams({
    strict: false
  }) as {
    teamId: string;
    projectSlug: string;
    templateId: string;
    version: string;
  };
  const { getToken } = useAuth();
  const navigate = useNavigate();
  // Tied to the version it was chosen on, since the page stays mounted
  // between versions. Defaults to the previous version.
  const [choice, setChoice] = useState<{
    on: string;
    compareTo: number | 'none';
  } | null>(null);
  const compareTo = choice?.on === version ? choice.compareTo : null;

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
  const template = templateQuery.data;

  const number = Number(version);
  const valid = Number.isInteger(number) && number > 0;
  const shownQuery = useTemplateVersion(templateId, valid ? number : null);
  const shown = shownQuery.data;
  const compareNumber =
    compareTo === 'none'
      ? null
      : (compareTo ?? (valid && number > 1 ? number - 1 : null));
  const compareQuery = useTemplateVersion(templateId, compareNumber);

  const others = template
    ? Array.from(
        { length: template.version },
        (_, i) => template.version - i
      ).filter((v) => v !== number)
    : [];
  const sameAsCurrent =
    !!shown &&
    !!template &&
    !shown.current &&
    sameDefinition(shown.definition, template.definition);

  const showSkeleton = useMinLoadingTime(
    templateQuery.isPending || (valid && shownQuery.isPending)
  );

  const toTemplate = (search?: { restore: number }) =>
    navigate({
      to: '/$teamId/$projectSlug/reports/templates/$templateId',
      params: { teamId, projectSlug, templateId },
      search
    });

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
          {
            label: template?.name ?? 'Template',
            onClick: () => toTemplate()
          },
          { label: `Version ${version}` }
        ]}
        title={`Version ${version}`}
        subtitle={template?.name}
        actions={
          shown && !shown.current ? (
            <PageHeaderButton
              onClick={() => toTemplate({ restore: shown.version })}
              disabled={sameAsCurrent}
              title={
                sameAsCurrent
                  ? 'It reports the same as the current version'
                  : 'Opens the template with what this version reported, to review and save as a new version'
              }
            >
              <RotateCcw size={13} />
              Load into editor
            </PageHeaderButton>
          ) : undefined
        }
      />
      <PageBody className="max-w-4xl">
        {showSkeleton ? (
          <div className="space-y-6">
            <Skeleton className="h-24 w-full" />
            <Skeleton className="h-64 w-full" />
          </div>
        ) : templateQuery.isError ||
          (shownQuery.isError && !isNotFound(shownQuery.error)) ? (
          <ErrorMessage
            message="This version couldn't be loaded."
            variant="banner"
          />
        ) : !shown ? (
          <ErrorMessage
            message={`This template has no version ${version}.`}
            variant="banner"
          />
        ) : (
          <>
            <dl className="card grid gap-4 p-4 sm:grid-cols-3">
              <Detail
                label="Saved"
                note={`By ${shown.createdByName ?? 'a former team member'}`}
              >
                {formatInstant(shown.dateCreated)}
              </Detail>
              <Detail
                label="Reports generated from it"
                note={
                  shown.current
                    ? 'The current version'
                    : sameAsCurrent
                      ? 'Reports the same as the current version'
                      : undefined
                }
              >
                {shown.reportCount}
              </Detail>
              {others.length > 0 && (
                <div className="min-w-0">
                  <label
                    htmlFor="compare-with"
                    className="text-xs text-text-muted"
                  >
                    Compare with
                  </label>
                  <Select
                    id="compare-with"
                    value={compareNumber ?? ''}
                    onChange={(e) =>
                      setChoice({
                        on: version,
                        compareTo: e.target.value
                          ? Number(e.target.value)
                          : 'none'
                      })
                    }
                    size="sm"
                    className="mt-0.5 w-full"
                  >
                    <option value="">Nothing</option>
                    {others.map((v) => (
                      <option key={v} value={v}>
                        Version {v}
                        {v === template?.version ? ' (current)' : ''}
                      </option>
                    ))}
                  </Select>
                </div>
              )}
            </dl>
            {compareQuery.isError ? (
              <ErrorMessage
                message={`Version ${compareNumber} couldn't be loaded to compare with.`}
                variant="banner"
              />
            ) : compareNumber !== null && !compareQuery.data ? (
              <Skeleton className="h-64 w-full" />
            ) : (
              <Contents
                version={shown}
                compareWith={compareQuery.data ?? null}
              />
            )}
          </>
        )}
      </PageBody>
    </>
  );
}
