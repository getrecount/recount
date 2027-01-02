import { useEffect, useState } from 'react';
import { useAuth } from '@/auth';
import { useParams } from '@tanstack/react-router';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { format, parseISO } from 'date-fns';
import {
  AlertTriangle,
  Clock,
  EyeOff,
  Layers,
  FlaskConical,
  GitCompareArrows,
  MoreHorizontal,
  Trash2
} from 'lucide-react';
import EnvironmentBadge from '@/components/EnvironmentBadge';
import ExpiryLabel from '@/components/ExpiryLabel';
import PageHeader, {
  PageHeaderButton,
  type Crumb
} from '@/components/PageHeader';
import { PostmanIcon } from '@/components/PostmanIcon';
import Popover, { MenuItem } from '@/components/Popover';

import { MetadataEntry } from '@/components/MetadataEntry';
import LookupButton from '@/components/lookups/LookupButton';
import LookupDrawer from '@/components/lookups/LookupDrawer';
import Skeleton, { useMinLoadingTime } from '@/components/Skeleton';
import { SpanDetailPanel } from '@/components/spans/SpanDetailPanel';
import { SpanTreeList } from '@/components/spans/SpanTreeList';
import { buildPostmanCollection } from '@/components/spans/utils';
import { ApiError } from '@/api/client';
import { getTrace, deleteTrace } from '@/api/traces';
import { getTraceLookups } from '@/api/lookups';
import { queryKeys } from '@/api/queryKeys';
import { formatDuration, formatRelativeTime } from '@/utils/format';
import { useSpanSelection } from '@/hooks/useSpanSelection';
import { usePageName } from '@/contexts/SidebarNavContext';
import { useIsPortalContext, useResolvedTeamId } from '@/contexts/TeamContext';
import { useRouteSlugs } from '@/contexts/PortalBrandingContext';
import { useTraceMemory } from '@/hooks/useTraceMemory';
import { usePortalAwareNav } from '@/hooks/usePortalAwareNav';
import { useProject } from '@/hooks/useTraceData';
import { useTraceWord } from '@/hooks/useTraceWord';

// In a portal this is usually deliberate: the team chooses which spans clients see.
function NoSpans({ portal }: { portal: boolean }) {
  return (
    <div className="flex h-full flex-col items-center justify-center gap-4 px-8 py-16 text-center">
      <div className="flex size-12 items-center justify-center rounded-control bg-text-primary/[0.05] text-text-muted">
        {portal ? <EyeOff size={20} /> : <Layers size={20} />}
      </div>
      <div className="max-w-sm space-y-1.5">
        <p className="text-base font-semibold text-text-primary">
          {portal ? 'No steps shared for this run' : 'No spans recorded'}
        </p>
        <p className="text-sm leading-relaxed text-text-secondary">
          {portal
            ? 'It ran, but none of its steps are shared with you. The team that runs this workflow chooses what appears here.'
            : 'This trace finished without recording any spans. Add spans with the SDK to see each step here.'}
        </p>
      </div>
    </div>
  );
}

export default function TraceDetailPage({
  sandbox = false
}: {
  sandbox?: boolean;
}) {
  const { traceId } = useParams({ strict: false }) as { traceId?: string };
  const { projectSlug, portalSlug } = useRouteSlugs();
  const teamId = useResolvedTeamId();
  const { getToken } = useAuth();
  const { navigate, tracesTarget, traceGroupTarget } = usePortalAwareNav();
  const w = useTraceWord();
  const memory = useTraceMemory(sandbox);
  const queryClient = useQueryClient();

  const traceQuery = useQuery({
    queryKey: queryKeys.trace(
      teamId!,
      projectSlug!,
      portalSlug,
      traceId!,
      sandbox
    ),
    queryFn: async ({ signal }) => {
      const token = await getToken();
      if (!token) {
        throw new Error('Not authenticated');
      }
      return getTrace(
        token,
        teamId!,
        projectSlug!,
        traceId!,
        sandbox,
        portalSlug,
        signal
      );
    },
    enabled: !!teamId && !!projectSlug && !!traceId
  });

  usePageName(traceQuery.data?.name ?? null);

  useEffect(() => {
    if (
      traceQuery.error instanceof ApiError &&
      traceQuery.error.status === 404
    ) {
      navigate({
        ...tracesTarget(sandbox),
        search: memory.backToListSearch(),
        replace: true
      });
    }
    // Only the error should redirect - the helpers are rebuilt each render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [traceQuery.error]);

  const trace = traceQuery.data ?? null;

  const lookupTarget = {
    teamSlug: teamId!,
    projectSlug: projectSlug!,
    portalSlug,
    traceId: traceId!,
    sandbox
  };
  const lookupsQuery = useQuery({
    queryKey: queryKeys.traceLookups(
      teamId!,
      projectSlug!,
      portalSlug,
      traceId!,
      sandbox
    ),
    queryFn: async ({ signal }) => {
      const token = await getToken();
      if (!token) {
        throw new Error('Not authenticated');
      }
      return getTraceLookups(token, lookupTarget, signal);
    },
    enabled: !!trace?.metadata && Object.keys(trace.metadata).length > 0
  });
  // Tied to its trace, so it closes on going to another.
  const [openLookup, setOpenLookup] = useState<{
    traceId: string;
    lookupId: string;
  } | null>(null);
  const drawerLookup =
    openLookup && openLookup.traceId === traceId
      ? lookupsQuery.data?.find((l) => l.id === openLookup.lookupId)
      : undefined;
  const toggleLookup = (lookupId: string) =>
    setOpenLookup((open) =>
      open && open.traceId === traceId && open.lookupId === lookupId
        ? null
        : { traceId: traceId!, lookupId }
    );

  const {
    selectedId,
    setSelectedId,
    selectedId2,
    setSelectedId2,
    topLevel,
    childrenMap,
    selectedSpan,
    parentGroupOfSelected,
    selectedSpan2,
    parentGroupOfSelected2,
    isLastSpan
  } = useSpanSelection(trace);

  const splitMode = selectedId2 !== null;

  const deleteMutation = useMutation({
    mutationFn: async () => {
      const token = await getToken();
      if (!token) {
        throw new Error('Not authenticated');
      }
      return deleteTrace(
        token,
        teamId!,
        projectSlug!,
        traceId!,
        sandbox,
        portalSlug
      );
    },
    onSuccess: () => {
      queryClient.invalidateQueries({
        queryKey: ['teams', teamId!, projectSlug!, 'traces']
      });
      navigate({
        ...tracesTarget(sandbox),
        search: memory.backToListSearch()
      });
    }
  });

  function handleDelete() {
    if (!confirm('Delete this trace? This cannot be undone.')) {
      return;
    }
    deleteMutation.mutate();
  }

  function downloadPostman() {
    if (!trace) {
      return;
    }
    const httpSpans = trace.spans.filter((s) => s.type === 'http');
    const json = JSON.stringify(
      buildPostmanCollection(httpSpans, trace.name),
      null,
      2
    );
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${trace.name.replace(/[^a-z0-9]/gi, '_')}.postman_collection.json`;
    a.click();
    URL.revokeObjectURL(url);
  }

  const isPortalContext = useIsPortalContext();

  const showSkeleton = useMinLoadingTime(traceQuery.isPending);
  const timezone = useProject().data?.timezone ?? 'UTC';

  const runLabel = trace
    ? format(parseISO(trace.dateCreated), 'd MMM, HH:mm:ss')
    : null;

  // The run's group, over a period that includes it. Sandbox has no groups.
  const groupTarget =
    trace && !sandbox
      ? traceGroupTarget(
          trace.name,
          trace.environment,
          memory.backToGroupSearch(
            trace.name,
            trace.environment,
            [trace.dateCreated],
            timezone
          )
        )
      : null;

  const breadcrumbs: Crumb[] = [
    {
      label: sandbox ? 'Sandbox traces' : 'Traces',
      onClick: () =>
        navigate({
          ...tracesTarget(sandbox),
          search: memory.backToListSearch()
        })
    },
    ...(trace && groupTarget
      ? [{ label: trace.name, onClick: () => navigate(groupTarget) }]
      : []),
    { label: runLabel ?? '…' }
  ];

  const header = (
    <PageHeader
      compact
      breadcrumbs={breadcrumbs}
      title={
        showSkeleton || !trace ? (
          <Skeleton className="my-1 h-5 w-64" />
        ) : (
          trace.name
        )
      }
      badges={
        trace &&
        !showSkeleton && (
          <>
            {sandbox && (
              <span className="inline-flex items-center gap-1 rounded-control bg-accent-muted px-2 py-0.5 text-[11px] font-medium text-accent">
                <FlaskConical size={10} />
                Sandbox
              </span>
            )}
            {trace.environment && (
              <EnvironmentBadge environment={trace.environment} />
            )}
            {trace.alertStatus && (
              <span
                className={`inline-flex items-center gap-1 rounded-control px-2 py-0.5 text-[11px] font-medium ${
                  trace.alertStatus === 'error'
                    ? 'bg-danger-muted text-danger'
                    : 'bg-warning-muted text-warning'
                }`}
              >
                <AlertTriangle size={10} />
                {trace.alertStatus === 'error' ? 'Error' : 'Warning'}
              </span>
            )}
          </>
        )
      }
      subtitle={
        trace &&
        !showSkeleton && (
          <span className="flex flex-wrap items-center gap-y-0.5 text-xs">
            {!!trace.durationMs && (
              <>
                <span className="flex items-center gap-1">
                  <Clock size={11} />
                  {formatDuration(trace.durationMs)}
                </span>
                <span className="mx-2 opacity-30">·</span>
              </>
            )}
            <span>{formatRelativeTime(trace.dateCreated)}</span>
            <span className="mx-2 opacity-30">·</span>
            <span>
              {trace.spans.length} {isPortalContext ? 'step' : 'span'}
              {trace.spans.length !== 1 ? 's' : ''}
            </span>
            <span className="mx-2 opacity-30">·</span>
            <ExpiryLabel date={trace.dateExpires} />
          </span>
        )
      }
      actions={
        trace &&
        !showSkeleton && (
          <>
            {groupTarget && (
              <PageHeaderButton
                onClick={() =>
                  navigate({
                    ...groupTarget,
                    search: { ...groupTarget.search, compare: trace.id }
                  })
                }
              >
                <GitCompareArrows size={13} />
                Compare with another {w.one}
              </PageHeaderButton>
            )}
            {trace.spans.some((s) => s.type === 'http') && (
              <PageHeaderButton onClick={downloadPostman}>
                <PostmanIcon size={13} />
                Export to Postman
              </PageHeaderButton>
            )}
            {/* Rare and irreversible, so it sits behind a menu. */}
            {!isPortalContext && (
              <Popover
                align="right"
                width="w-48"
                trigger={({ open, toggle }) => (
                  <PageHeaderButton
                    aria-label="More"
                    aria-expanded={open}
                    onClick={toggle}
                    disabled={deleteMutation.isPending}
                    iconOnly
                  >
                    <MoreHorizontal size={15} />
                  </PageHeaderButton>
                )}
              >
                {(close) => (
                  <div className="p-1.5">
                    <MenuItem
                      danger
                      icon={<Trash2 size={14} />}
                      onClick={() => {
                        close();
                        handleDelete();
                      }}
                    >
                      Delete trace
                    </MenuItem>
                  </div>
                )}
              </Popover>
            )}
          </>
        )
      }
    />
  );

  const hasMetadata =
    !showSkeleton &&
    !!trace?.metadata &&
    Object.keys(trace.metadata).length > 0;
  // Show one explanation instead of an empty tree beside "select a span".
  const noSpans = !showSkeleton && !!trace && trace.spans.length === 0;
  const showSidebar = !noSpans || hasMetadata;

  const sidebarContent = (
    <div className="flex flex-col">
      {hasMetadata && (
        <div className="grid grid-cols-2 gap-x-4 gap-y-2 border-b border-border px-5 py-3">
          {Object.entries(trace!.metadata as Record<string, unknown>).map(
            ([key, value]) => {
              const lookup = lookupsQuery.data?.find(
                (l) => l.metadataKey === key
              );
              return (
                <MetadataEntry
                  key={key}
                  metaKey={key}
                  value={String(value ?? '')}
                  action={
                    lookup && (
                      <LookupButton
                        lookup={lookup}
                        open={drawerLookup?.id === lookup.id}
                        onToggle={() => toggleLookup(lookup.id)}
                      />
                    )
                  }
                />
              );
            }
          )}
        </div>
      )}

      <div className="py-1">
        {showSkeleton ? (
          <div className="space-y-1 p-2 pt-3">
            {Array.from({ length: 7 }).map((_, i) => (
              <Skeleton
                key={i}
                className={`h-6 rounded ${i % 3 === 1 ? 'ml-4' : ''}`}
              />
            ))}
          </div>
        ) : trace && !noSpans ? (
          <div>
            <SpanTreeList
              topLevel={topLevel}
              childrenMap={childrenMap}
              selectedId={selectedId}
              onSelect={setSelectedId}
              onSelectCompare={setSelectedId2}
              isPortalUser={isPortalContext}
            />
          </div>
        ) : null}
      </div>
    </div>
  );

  const mainContent = (
    <div className="h-full w-full">
      {showSkeleton ? (
        <div className="p-6">
          <Skeleton className="h-5 w-40" />
          <Skeleton className="mt-2 h-3 w-24" />
          <Skeleton className="mt-8 h-40 w-full rounded" />
        </div>
      ) : noSpans ? (
        <NoSpans portal={isPortalContext} />
      ) : trace ? (
        <SpanDetailPanel
          selectedId={selectedId}
          selectedSpan={selectedSpan}
          parentGroupOfSelected={parentGroupOfSelected}
          selectedId2={selectedId2}
          selectedSpan2={selectedSpan2}
          parentGroupOfSelected2={parentGroupOfSelected2}
          childrenMap={childrenMap}
          isLastSpan={isLastSpan}
          splitMode={splitMode}
          onClearCompare={() => setSelectedId2(null)}
          showLinkCopy
          showPortalUserBadge={!isPortalContext}
        />
      ) : null}
    </div>
  );

  // A full-height column with each pane scrolling on its own, not a sticky
  // header: split mode needs a bounded height to divide.
  return (
    <div
      className={`flex flex-col ${isPortalContext ? 'h-[calc(100dvh-3.5rem)] lg:h-dvh' : 'h-full'}`}
    >
      {header}
      <div
        className={`flex min-h-0 flex-1 ${isPortalContext ? 'bg-bg-surface' : ''}`}
      >
        {/* Both panes are see-through; the tree masks its rail with --tree-bg.
            A portal's card colour already matches the tree's default. */}
        {showSidebar && (
          <div
            className={`w-80 shrink-0 overflow-y-auto border-r border-border ${isPortalContext ? '' : '[--tree-bg:var(--color-bg-base)]'}`}
          >
            {sidebarContent}
          </div>
        )}
        {/* relative: otherwise sr-only text in a long table, being absolutely
            positioned, escapes the pane and makes the whole page scroll. */}
        <div
          className={`relative min-w-0 flex-1 overflow-y-auto ${isPortalContext ? '' : '[--pane-bg:color-mix(in_srgb,var(--color-bg-base)_70%,transparent)]'}`}
        >
          {mainContent}
        </div>
        {/* Beside the trace, not over it, so spans stay clickable. */}
        {drawerLookup && trace && (
          <LookupDrawer
            key={drawerLookup.id}
            lookup={drawerLookup}
            value={String(
              (trace.metadata as Record<string, unknown>)[
                drawerLookup.metadataKey
              ] ?? ''
            )}
            target={lookupTarget}
            portal={isPortalContext}
            onClose={() => setOpenLookup(null)}
          />
        )}
      </div>
    </div>
  );
}
