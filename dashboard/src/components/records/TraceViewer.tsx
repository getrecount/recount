import { SpanDetailPanel } from '@/components/spans/SpanDetailPanel';
import { SpanTreeList } from '@/components/spans/SpanTreeList';
import { useSpanSelection } from '@/hooks/useSpanSelection';
import type { TraceDetail } from '@/types/trace';

// Live or archived.
export default function TraceViewer({
  trace,
  portal
}: {
  trace: TraceDetail;
  // Steps, not spans, and no "portal" badges.
  portal: boolean;
}) {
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

  if (trace.spans.length === 0) {
    return (
      <p className="rounded-surface border border-border bg-bg-surface px-4 py-6 text-sm text-text-muted">
        {portal
          ? 'None of this run’s steps are shared with this portal.'
          : 'This trace has no spans.'}
      </p>
    );
  }
  return (
    <div className="grid h-[36rem] grid-cols-[minmax(14rem,18rem)_1fr] overflow-hidden rounded-surface border border-border bg-bg-surface">
      <div className="overflow-y-auto border-r border-border py-1">
        <SpanTreeList
          topLevel={topLevel}
          childrenMap={childrenMap}
          selectedId={selectedId}
          onSelect={setSelectedId}
          onSelectCompare={setSelectedId2}
          isPortalUser={portal}
        />
      </div>
      {/* relative, so the pane clips absolutely positioned content. */}
      <div className="relative min-w-0 overflow-y-auto">
        <SpanDetailPanel
          selectedId={selectedId}
          selectedSpan={selectedSpan}
          parentGroupOfSelected={parentGroupOfSelected}
          selectedId2={selectedId2}
          selectedSpan2={selectedSpan2}
          parentGroupOfSelected2={parentGroupOfSelected2}
          childrenMap={childrenMap}
          isLastSpan={isLastSpan}
          splitMode={selectedId2 !== null}
          onClearCompare={() => setSelectedId2(null)}
          showPortalUserBadge={!portal}
        />
      </div>
    </div>
  );
}
