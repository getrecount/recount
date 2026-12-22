import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { format } from 'date-fns';
import { ExternalLink, RotateCw, X } from 'lucide-react';

import { useAuth } from '@/auth';
import { ApiError } from '@/api/client';
import {
  runTraceLookup,
  type LookupField,
  type LookupResult,
  type TraceLookup
} from '@/api/lookups';
import { queryKeys } from '@/api/queryKeys';
import { iconButtonClassName } from '@/components/Button';
import JsonView from '@/components/JsonView';
import SegmentedControl from '@/components/SegmentedControl';
import Skeleton from '@/components/Skeleton';
import { lookupErrorMessage } from './lookupErrorMessage';

export type LookupTarget = {
  teamSlug: string;
  projectSlug: string;
  portalSlug?: string;
  traceId: string;
  sandbox: boolean;
};

function FieldValue({ value }: { value: LookupField['value'] }) {
  if (value === null || value === '') {
    return <span className="text-text-muted">-</span>;
  }
  if (typeof value === 'boolean') {
    return <>{value ? 'Yes' : 'No'}</>;
  }
  return <>{String(value)}</>;
}

function Fields({
  result
}: {
  result: Extract<LookupResult, { status: 'ok' }>;
}) {
  const sections = result.sections.filter((s) => s.fields.length > 0);
  if (sections.length === 0) {
    return <p className="text-sm text-text-muted">Nothing to show.</p>;
  }
  return (
    <div className="flex flex-col gap-5">
      {sections.map((section, i) => (
        <section key={i}>
          {section.label && (
            <h4 className="mb-1 label-mono text-text-muted">{section.label}</h4>
          )}
          <dl>
            {section.fields.map((field, j) => (
              <div
                key={j}
                className="flex justify-between gap-4 border-b border-border py-2 text-xs last:border-b-0"
              >
                <dt className="shrink-0 text-text-muted">{field.label}</dt>
                <dd className="min-w-0 break-words text-right font-mono text-text-primary">
                  <FieldValue value={field.value} />
                </dd>
              </div>
            ))}
          </dl>
        </section>
      ))}
    </div>
  );
}

function Raw({ value }: { value: unknown }) {
  return (
    <JsonView
      value={value}
      code={JSON.stringify(value, null, 2)}
      label="Response"
    />
  );
}

function Body({
  result,
  value,
  view,
  portal
}: {
  result: LookupResult;
  value: string;
  view: 'fields' | 'raw';
  portal: boolean;
}) {
  if (result.status === 'not_found') {
    return (
      <p className="text-sm text-text-muted">Nothing found for {value}.</p>
    );
  }
  if (result.status === 'error') {
    return (
      <div className="flex flex-col gap-4">
        <p className="text-sm text-danger">
          {lookupErrorMessage(result.error, result.httpStatus, { portal })}
        </p>
        {!portal && result.raw !== undefined && <Raw value={result.raw} />}
      </div>
    );
  }
  return view === 'raw' ? (
    <Raw value={result.raw} />
  ) : (
    <Fields result={result} />
  );
}

function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

// Fetched by the browser straight from the team's system, so it never passes
// through Recount, and never cached.
export default function LookupDrawer({
  lookup,
  value,
  target,
  portal,
  onClose
}: {
  lookup: TraceLookup;
  value: string;
  target: LookupTarget;
  portal: boolean;
  onClose: () => void;
}) {
  const { getToken } = useAuth();
  const [view, setView] = useState<'fields' | 'raw'>('fields');

  const query = useQuery({
    queryKey: queryKeys.traceLookupResult(
      target.teamSlug,
      target.projectSlug,
      target.portalSlug,
      target.traceId,
      target.sandbox,
      lookup.id
    ),
    queryFn: async ({ signal }) => {
      const token = await getToken();
      if (!token) {
        throw new Error('Not authenticated');
      }
      return runTraceLookup(token, target, lookup.id, signal);
    },
    retry: false,
    staleTime: Infinity,
    gcTime: 0,
    refetchOnWindowFocus: false
  });

  const result = query.data;
  const title = (result?.status === 'ok' && result.title) || value;

  return (
    <aside
      aria-label={lookup.label}
      className="fixed inset-0 z-30 flex flex-col overflow-y-auto bg-bg-surface lg:static lg:z-auto lg:w-[26rem] lg:shrink-0 lg:border-l lg:border-border-strong"
    >
      <div className="sticky top-0 z-10 border-b border-border bg-bg-surface px-5 py-3.5">
        <div className="flex items-start gap-2">
          <div className="min-w-0 flex-1">
            <p className="label-mono text-text-muted">{lookup.metadataKey}</p>
            <h3 className="mt-1 truncate text-sm font-semibold tracking-tight text-text-primary">
              {title}
            </h3>
          </div>
          <button
            type="button"
            aria-label="Refresh"
            title="Refresh"
            onClick={() => query.refetch()}
            disabled={query.isFetching}
            className={iconButtonClassName('secondary', '', 'xs')}
          >
            <RotateCw
              size={13}
              className={query.isFetching ? 'animate-spin' : ''}
            />
          </button>
          <button
            type="button"
            aria-label="Close"
            title="Close"
            onClick={onClose}
            className={iconButtonClassName('secondary', '', 'xs')}
          >
            <X size={14} />
          </button>
        </div>
        {result?.status === 'ok' && (
          <div className="mt-3">
            <SegmentedControl
              label="Show"
              value={view}
              onChange={setView}
              segments={[
                { value: 'fields', label: 'Fields' },
                { value: 'raw', label: 'Raw' }
              ]}
            />
          </div>
        )}
      </div>

      <div className="flex-1 px-5 py-4">
        {query.isPending ? (
          <div className="flex flex-col gap-2" aria-label="Loading">
            <Skeleton className="h-3 w-24" />
            <Skeleton className="h-7 w-full" />
            <Skeleton className="h-7 w-full" />
            <Skeleton className="h-7 w-2/3" />
          </div>
        ) : query.isError ? (
          <p className="text-sm text-danger">
            {query.error instanceof ApiError && query.error.status === 429
              ? query.error.message
              : "This couldn't be loaded right now."}
          </p>
        ) : (
          <Body result={query.data} value={value} view={view} portal={portal} />
        )}
      </div>

      {result && (
        <div className="flex flex-wrap items-center gap-3 border-t border-border px-5 py-3 text-xs">
          {result.status === 'ok' && result.url && (
            <a
              href={result.url}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 text-accent hover:text-accent-hover"
            >
              Open in {hostOf(result.url)}
              <ExternalLink size={11} />
            </a>
          )}
          <span className="ml-auto text-text-muted">
            Fetched {format(query.dataUpdatedAt, 'HH:mm:ss')}
          </span>
        </div>
      )}
    </aside>
  );
}
