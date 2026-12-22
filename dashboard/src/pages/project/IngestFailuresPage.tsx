import { useState } from 'react';
import { useAuth } from '@/auth';
import { useParams } from '@tanstack/react-router';
import { ChevronDown, ChevronRight, RefreshCw } from 'lucide-react';
import { useQuery } from '@tanstack/react-query';

import PageHeader, {
  PageBody,
  PageHeaderButton
} from '@/components/PageHeader';
import Pagination from '@/components/Pagination';
import { TableSkeleton, useMinLoadingTime } from '@/components/Skeleton';
import { getIngestFailures } from '@/api/ingestFailures';
import { queryKeys } from '@/api/queryKeys';
import { formatRelativeTime } from '@/utils/format';
import type { IngestFailure } from '@/types/ingestFailure';
import EmptyState from '@/components/EmptyState';

function ErrorRow({ failure }: { failure: IngestFailure }) {
  const [expanded, setExpanded] = useState(false);
  const errors = failure.errors;
  const firstError = errors[0];

  return (
    <>
      <tr
        onClick={() => setExpanded((v) => !v)}
        className="cursor-pointer border-b border-border last:border-0 hover:bg-bg-elevated/50"
      >
        <td className="px-4 py-3">
          <div className="flex items-center gap-2">
            {expanded ? (
              <ChevronDown size={13} className="shrink-0 text-text-muted" />
            ) : (
              <ChevronRight size={13} className="shrink-0 text-text-muted" />
            )}
            {failure.traceName ? (
              <span className="text-sm font-medium text-text-primary">
                {failure.traceName}
              </span>
            ) : (
              <span className="font-mono text-xs text-text-muted">
                {failure.id.slice(0, 8)}
              </span>
            )}
          </div>
        </td>
        <td className="px-4 py-3 text-sm text-text-secondary">
          {formatRelativeTime(failure.dateCreated)}
        </td>
        <td className="px-4 py-3">
          <div className="flex items-center gap-2">
            <span className="inline-flex items-center gap-1.5 rounded-control bg-danger/10 px-2 py-0.5 text-xs font-medium text-danger">
              {errors.length} error{errors.length !== 1 ? 's' : ''}
            </span>
            {failure.sandbox && (
              <span className="inline-flex items-center rounded-control bg-accent/10 px-2 py-0.5 text-xs font-medium text-accent">
                sandbox
              </span>
            )}
          </div>
        </td>
        <td className="px-4 py-3 text-sm text-text-muted">
          {firstError ? (
            <span>
              <span className="font-mono text-xs text-text-secondary">
                {firstError.path}
              </span>
              {' - '}
              {firstError.message}
              {errors.length > 1 && (
                <span className="text-text-muted">
                  {' '}
                  +{errors.length - 1} more
                </span>
              )}
            </span>
          ) : null}
        </td>
      </tr>
      {expanded && (
        <tr className="border-b border-border bg-bg-elevated last:border-0">
          <td colSpan={4} className="px-4 pb-4 pt-2">
            <div className="space-y-1.5">
              <p className="mb-2 text-xs font-medium text-text-muted">
                Validation errors
              </p>
              {errors.map((err, i) => (
                <div
                  key={i}
                  className="flex gap-3 rounded-control bg-danger/5 px-3 py-2 text-xs"
                >
                  <span className="shrink-0 font-mono text-danger">
                    {err.path}
                  </span>
                  <span className="text-text-secondary">{err.message}</span>
                </div>
              ))}
            </div>
          </td>
        </tr>
      )}
    </>
  );
}

export default function IngestFailuresPage() {
  const { teamId, projectSlug } = useParams({ strict: false });
  const { getToken } = useAuth();
  const [page, setPage] = useState(1);

  const query = useQuery({
    queryKey: queryKeys.ingestFailures(teamId!, projectSlug!, page),
    queryFn: async ({ signal }) => {
      const token = await getToken();
      if (!token) {
        throw new Error('Not authenticated');
      }
      return getIngestFailures(token, teamId!, projectSlug!, { page, signal });
    },
    enabled: !!teamId && !!projectSlug
  });

  const showSkeleton = useMinLoadingTime(query.isPending);
  const failures = query.data?.data ?? [];
  const paginationMeta = query.data?.meta;
  const isEmpty = !showSkeleton && failures.length === 0 && page === 1;

  return (
    <>
      <PageHeader
        title="Ingest failures"
        subtitle="Errors from failed ingest requests. Kept for 7 days."
        actions={
          <PageHeaderButton
            onClick={() => query.refetch()}
            disabled={query.isFetching}
          >
            <RefreshCw
              size={13}
              className={query.isFetching ? 'animate-spin' : ''}
            />
            Refresh
          </PageHeaderButton>
        }
      />
      <PageBody className="gap-4">
        {isEmpty ? (
          <EmptyState
            status="0 failed in the last 7 days"
            tone="ok"
            title="Every trace was recorded"
            description="When a trace can't be stored, it's listed here for 7 days with the reason, so you can fix whatever sent it."
          />
        ) : showSkeleton ? (
          <TableSkeleton columns={4} />
        ) : (
          <>
            <div className="card overflow-hidden">
              <table className="w-full">
                <thead>
                  <tr className="border-b border-border">
                    <th className="px-4 py-3 text-left label-mono text-text-muted">
                      Trace
                    </th>
                    <th className="px-4 py-3 text-left label-mono text-text-muted">
                      When
                    </th>
                    <th className="px-4 py-3 text-left label-mono text-text-muted">
                      Errors
                    </th>
                    <th className="px-4 py-3 text-left label-mono text-text-muted">
                      Summary
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {failures.map((f) => (
                    <ErrorRow key={f.id} failure={f} />
                  ))}
                </tbody>
              </table>
            </div>
            {paginationMeta && (
              <Pagination
                page={page}
                totalPages={paginationMeta.totalPages}
                total={paginationMeta.total}
                pageSize={paginationMeta.pageSize}
                onPageChange={setPage}
              />
            )}
          </>
        )}
      </PageBody>
    </>
  );
}
