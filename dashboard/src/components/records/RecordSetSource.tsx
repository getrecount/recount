import { useState } from 'react';
import { AlertTriangle, Check, ChevronDown, Search } from 'lucide-react';

import Popover from '@/components/Popover';
import { childSpans } from '@/utils/recordFields';
import { RETENTION_LABELS } from '@/utils/recordFormat';
import type { RecordScopeFilter, RecordSetDefinition } from '@/types/record';
import type { Span, TraceDetail } from '@/types/trace';

// A record set's source as one sentence of choices: "One row per trace of
// Order fulfilment in production, kept for 2 years".

type NameFilter = Extract<RecordScopeFilter, { field: 'name' }>;

const pill =
  'inline-flex max-w-full items-center gap-1 rounded-control border border-dashed border-border-strong bg-bg-elevated/60 px-2 py-0.5 align-baseline font-medium text-text-primary transition-colors hover:border-text-muted hover:bg-bg-elevated';

function PillSelect({
  label,
  value,
  onChange,
  children
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  children: React.ReactNode;
}) {
  return (
    <span className="relative inline-flex align-baseline">
      <select
        aria-label={label}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className={`${pill} cursor-pointer appearance-none pr-6 [field-sizing:content]`}
      >
        {children}
      </select>
      <ChevronDown
        size={13}
        className="pointer-events-none absolute right-1.5 top-1/2 -translate-y-1/2 text-text-muted"
      />
    </span>
  );
}

function WorkflowPicker({
  filter,
  workflows,
  onChange
}: {
  filter: NameFilter | null;
  workflows: { name: string; runs: number }[];
  onChange: (filter: NameFilter | null) => void;
}) {
  const [search, setSearch] = useState('');
  const typed = search.trim();
  const shown = workflows.filter((w) =>
    w.name.toLowerCase().includes(typed.toLowerCase())
  );
  const exact = workflows.some((w) => w.name === typed);
  const label = !filter?.value
    ? 'any workflow'
    : filter.op === 'contains'
      ? `workflows containing “${filter.value}”`
      : filter.value;
  const option =
    'flex w-full items-center gap-2.5 rounded-control px-2.5 py-2 text-left text-sm text-text-primary hover:bg-bg-elevated';
  return (
    <Popover
      className="inline-block align-baseline"
      width="w-80"
      trigger={({ open, toggle }) => (
        <button
          type="button"
          aria-label="Workflow"
          aria-expanded={open}
          onClick={toggle}
          className={`${pill} ${filter?.value ? '' : '!border-warning/60 !text-warning'}`}
        >
          <span className="truncate">{label}</span>
          <ChevronDown size={13} className="shrink-0 text-text-muted" />
        </button>
      )}
    >
      {(close) => {
        const choose = (next: NameFilter | null) => {
          onChange(next);
          setSearch('');
          close();
        };
        return (
          <div className="text-left text-sm font-normal">
            <div className="relative border-b border-border">
              <Search
                size={14}
                className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-text-muted"
              />
              <input
                autoFocus
                aria-label="Find a workflow"
                placeholder="Find a workflow, or type a name"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && typed) {
                    e.preventDefault();
                    choose({ field: 'name', op: 'is', value: typed });
                  }
                }}
                className="w-full bg-transparent py-2.5 pl-9 pr-3 text-sm text-text-primary placeholder:text-text-muted focus:outline-none"
              />
            </div>
            <div className="max-h-72 overflow-y-auto p-1.5">
              {shown.map((w) => {
                const chosen = filter?.op === 'is' && filter.value === w.name;
                return (
                  <button
                    key={w.name}
                    type="button"
                    onClick={() =>
                      choose({ field: 'name', op: 'is', value: w.name })
                    }
                    className={option}
                  >
                    <Check
                      size={14}
                      className={`shrink-0 ${chosen ? '' : 'invisible'}`}
                    />
                    <span className="min-w-0 flex-1 truncate">{w.name}</span>
                    <span className="shrink-0 text-xs tabular-nums text-text-muted">
                      {w.runs.toLocaleString('en')}{' '}
                      {w.runs === 1 ? 'trace' : 'traces'}
                    </span>
                  </button>
                );
              })}
              {typed && !exact && (
                <button
                  type="button"
                  onClick={() =>
                    choose({ field: 'name', op: 'is', value: typed })
                  }
                  className={option}
                >
                  <span className="w-3.5 shrink-0" />
                  <span className="min-w-0 truncate">
                    Workflows named exactly “{typed}”
                  </span>
                </button>
              )}
              {typed && (
                <button
                  type="button"
                  onClick={() =>
                    choose({ field: 'name', op: 'contains', value: typed })
                  }
                  className={option}
                >
                  <span className="w-3.5 shrink-0" />
                  <span className="min-w-0 truncate">
                    Every workflow whose name contains “{typed}”
                  </span>
                </button>
              )}
              {!typed && shown.length === 0 && (
                <p className="px-2.5 py-2 text-text-muted">
                  No traces in the last 30 days. Type the workflow&apos;s name.
                </p>
              )}
              {filter?.value && (
                <button
                  type="button"
                  onClick={() => choose(null)}
                  className={`${option} mt-1 border-t border-border text-text-muted`}
                >
                  <span className="w-3.5 shrink-0" />
                  Any workflow
                </button>
              )}
            </div>
          </div>
        );
      }}
    </Popover>
  );
}

function groupNames(sample: TraceDetail | null): string[] {
  const names = (sample?.spans ?? [])
    .filter((s: Span) => s.type === 'group')
    .map((s) => s.name);
  return [...new Set(names)];
}

export default function RecordSetSource({
  name,
  onNameChange,
  definition,
  onChange,
  sample,
  workflows,
  environments
}: {
  name: string;
  onNameChange: (name: string) => void;
  definition: RecordSetDefinition;
  onChange: (definition: RecordSetDefinition) => void;
  // Usually the latest trace in scope.
  sample: TraceDetail | null;
  workflows: { name: string; runs: number }[];
  environments: string[];
}) {
  const { scope, grain } = definition;
  // Only the first workflow and environment conditions are shown; the rest are kept.
  const nameFilter =
    (scope.find((f) => f.field === 'name') as NameFilter | undefined) ?? null;
  const environment = scope.find((f) => f.field === 'environment') ?? null;
  const others = scope.filter((f) => f !== nameFilter && f !== environment);

  function setScope(next: {
    name?: NameFilter | null;
    environment?: string | null;
  }) {
    const nextName = next.name !== undefined ? next.name : nameFilter;
    const nextEnv =
      next.environment !== undefined
        ? next.environment
        : (environment?.value ?? null);
    onChange({
      ...definition,
      scope: [
        ...(nextName ? [nextName] : []),
        ...(nextEnv
          ? [
              {
                field: 'environment' as const,
                op: 'is' as const,
                value: nextEnv
              }
            ]
          : []),
        ...others
      ]
    });
  }

  const groups = groupNames(sample);
  if (
    grain.kind === 'child' &&
    grain.groupSpan &&
    !groups.includes(grain.groupSpan)
  ) {
    groups.push(grain.groupSpan);
  }
  // A trace with no items still makes one row.
  const rows =
    sample && grain.kind === 'child'
      ? Math.max(1, childSpans(sample, grain).length)
      : 1;
  const envs = [...environments];
  if (environment?.value && !envs.includes(environment.value)) {
    envs.push(environment.value);
  }

  return (
    <section className="rounded-surface border border-border bg-bg-surface">
      <div className="border-b border-border px-5 py-4">
        <label
          htmlFor="record-set-name"
          className="text-xs font-medium text-text-muted"
        >
          Name
        </label>
        <input
          id="record-set-name"
          value={name}
          maxLength={100}
          placeholder="Name this record set, e.g. Processed orders"
          onChange={(e) => onNameChange(e.target.value)}
          className="mt-1 block w-full bg-transparent text-lg font-semibold tracking-tight text-text-primary placeholder:font-normal placeholder:text-text-muted focus:outline-none"
        />
      </div>
      <div className="space-y-2 px-5 py-4">
        <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2">
          <p className="text-[15px] leading-9 text-text-secondary">
            One row per{' '}
            <PillSelect
              label="One row per"
              value={grain.kind === 'trace' ? '' : grain.groupSpan}
              onChange={(value) =>
                onChange({
                  ...definition,
                  grain: value
                    ? { kind: 'child', groupSpan: value }
                    : { kind: 'trace' }
                })
              }
            >
              <option value="">trace</option>
              {groups.map((g) => (
                <option key={g} value={g}>
                  item in “{g}”
                </option>
              ))}
            </PillSelect>{' '}
            of{' '}
            <WorkflowPicker
              filter={nameFilter}
              workflows={workflows}
              onChange={(filter) => setScope({ name: filter })}
            />{' '}
            in{' '}
            <PillSelect
              label="Environment"
              value={environment?.value ?? ''}
              onChange={(value) => setScope({ environment: value || null })}
            >
              <option value="">any environment</option>
              {envs.map((env) => (
                <option key={env} value={env}>
                  {env}
                </option>
              ))}
            </PillSelect>
            , kept for{' '}
            <PillSelect
              label="Keep records for"
              value={definition.retention}
              onChange={(value) =>
                onChange({
                  ...definition,
                  retention: value as RecordSetDefinition['retention']
                })
              }
            >
              {Object.entries(RETENTION_LABELS).map(([key, label]) => (
                <option key={key} value={key}>
                  {label}
                </option>
              ))}
            </PillSelect>
          </p>
          {sample && (
            <span className="shrink-0 rounded-control bg-bg-elevated px-3 py-1 text-xs tabular-nums text-text-secondary">
              The trace below makes {rows.toLocaleString('en')}{' '}
              {rows === 1 ? 'row' : 'rows'}
            </span>
          )}
        </div>
        {!nameFilter?.value && (
          <p className="flex items-center gap-2 text-sm text-warning">
            <AlertTriangle size={14} className="shrink-0" />
            Choose a workflow, or every trace of every workflow gets a row.
          </p>
        )}
        {others.length > 0 && (
          <p className="text-sm text-text-muted">
            Plus {others.length} more{' '}
            {others.length === 1 ? 'condition' : 'conditions'} on which traces
            are kept, set in the JSON.
          </p>
        )}
      </div>
    </section>
  );
}
