import { type ReactNode, useRef, useState } from 'react';
import { Check, Clock, Flag, Link2, MousePointerClick, X } from 'lucide-react';

import { usePageChrome } from '@/components/PageHeader';

import { PanelHeader, PanelIconBadge } from '@/components/PanelHeader';
import { Tooltip } from '@/components/Tooltip';
import { formatDuration, linkifyText } from '@/utils/format';
import { PortalUserBadge } from './PortalUserBadge';
import SpanDetail, { SpanContent } from './SpanDetail';
import { SpanIcon } from './SpanList';
import type { Span } from '@/types/trace';

type PaneState = {
  selectedId: string | null;
  selectedSpan: Span | null;
  parentGroupOfSelected: Span | null;
};

function PaneContent({
  paneState,
  childrenMap,
  isLastSpan,
  showLinkCopy,
  showPortalUserBadge,
  emptyMessage,
  isSplit,
  extraActions
}: {
  paneState: PaneState;
  childrenMap: Map<number, Span[]>;
  isLastSpan: (span: Span) => boolean;
  showLinkCopy?: boolean;
  showPortalUserBadge?: boolean;
  emptyMessage: string;
  isSplit: boolean;
  extraActions?: ReactNode;
}) {
  const [copiedLink, setCopiedLink] = useState(false);
  const { selectedSpan, parentGroupOfSelected } = paneState;

  if (
    selectedSpan &&
    selectedSpan.type !== 'group' &&
    selectedSpan.type !== 'message' &&
    !parentGroupOfSelected
  ) {
    return (
      <SpanDetail
        span={selectedSpan}
        isLast={isLastSpan(selectedSpan)}
        showPortalUserBadge={showPortalUserBadge}
        showLinkCopy={showLinkCopy}
        extraActions={extraActions}
      />
    );
  }

  if (selectedSpan?.type === 'group' || parentGroupOfSelected) {
    const groupSpan = parentGroupOfSelected ?? selectedSpan!;
    const groupChildren = childrenMap.get(groupSpan.order) ?? [];
    return (
      <div>
        <PanelHeader
          icon={
            isLastSpan(groupSpan) ? (
              <PanelIconBadge bg="bg-success">
                <Flag size={9} className="text-bg-base" />
              </PanelIconBadge>
            ) : undefined
          }
          title={groupSpan.name}
          description={groupSpan.description ?? undefined}
          actions={
            <div className="flex items-center gap-3">
              <span className="text-xs tabular-nums text-text-muted">
                {groupChildren.length} span
                {groupChildren.length !== 1 ? 's' : ''}
              </span>
              {groupSpan.durationMs !== null && (
                <div className="flex items-center gap-1 text-xs tabular-nums text-text-muted">
                  <Clock size={11} />
                  {formatDuration(groupSpan.durationMs)}
                </div>
              )}
              {showLinkCopy && (
                <Tooltip label="Copy link to span" side="bottom">
                  <button
                    onClick={() => {
                      const url = `${window.location.origin}${window.location.pathname}#span-${groupSpan.id}`;
                      navigator.clipboard.writeText(url);
                      setCopiedLink(true);
                      setTimeout(() => setCopiedLink(false), 2000);
                    }}
                    className="flex items-center rounded text-text-muted hover:text-text-primary"
                  >
                    {copiedLink ? <Check size={16} /> : <Link2 size={16} />}
                  </button>
                </Tooltip>
              )}
              {extraActions}
            </div>
          }
        />
        {groupChildren.map((child, i) => {
          const isChildPortalVisible =
            showPortalUserBadge &&
            child.type !== 'group' &&
            child.visibility === 'portal';
          const childHasContent = child.input !== null || child.output !== null;
          const supportsInlinePortalUserBadge =
            childHasContent &&
            (child.type === 'table' ||
              child.type === 'json' ||
              child.type === 'chart');
          const childPortalUserBadge = isChildPortalVisible ? (
            <PortalUserBadge />
          ) : undefined;

          return (
            <div
              key={child.id}
              id={`group-child-${child.id}`}
              className={i > 0 ? 'border-t border-border' : ''}
            >
              <div className="flex items-center gap-2.5 px-5 py-3">
                <div className="flex w-4 shrink-0 items-center justify-center">
                  <SpanIcon span={child} isLast={false} />
                </div>
                <span className="flex-1 truncate text-sm font-medium text-text-primary">
                  {child.name}
                </span>
                {isChildPortalVisible && !supportsInlinePortalUserBadge && (
                  <PortalUserBadge />
                )}
                {child.durationMs !== null && (
                  <span className="text-xs tabular-nums text-text-muted">
                    {formatDuration(child.durationMs)}
                  </span>
                )}
              </div>
              {child.description && (
                <p className="px-5 pb-2 text-xs text-text-muted">
                  {linkifyText(
                    child.description,
                    'underline hover:opacity-80 text-text-muted'
                  )}
                </p>
              )}
              {(child.input !== null || child.output !== null) && (
                <div className="px-5 pb-5">
                  <SpanContent
                    span={child}
                    portalUserBadge={
                      supportsInlinePortalUserBadge
                        ? childPortalUserBadge
                        : undefined
                    }
                  />
                </div>
              )}
            </div>
          );
        })}
      </div>
    );
  }

  return (
    <div className={`flex flex-col ${isSplit ? 'py-10' : 'h-full'}`}>
      {extraActions && (
        <div className="flex justify-end px-5 py-3">{extraActions}</div>
      )}
      <div className="flex flex-1 flex-col items-center justify-center gap-3 px-8 py-6 text-center">
        <div className="flex size-10 items-center justify-center rounded-control bg-text-primary/[0.05] text-text-muted">
          <MousePointerClick size={17} />
        </div>
        <p className="text-sm text-text-secondary">{emptyMessage}</p>
      </div>
    </div>
  );
}

export function SpanDetailPanel({
  selectedId,
  selectedSpan,
  parentGroupOfSelected,
  selectedId2,
  selectedSpan2,
  parentGroupOfSelected2,
  childrenMap,
  isLastSpan,
  splitMode,
  onClearCompare,
  showLinkCopy = false,
  showPortalUserBadge = false
}: {
  selectedId: string | null;
  selectedSpan: Span | null;
  parentGroupOfSelected: Span | null;
  selectedId2: string | null;
  selectedSpan2: Span | null;
  parentGroupOfSelected2: Span | null;
  childrenMap: Map<number, Span[]>;
  isLastSpan: (span: Span) => boolean;
  splitMode: boolean;
  onClearCompare: () => void;
  showLinkCopy?: boolean;
  showPortalUserBadge?: boolean;
}) {
  // A portal calls spans steps.
  const noun = usePageChrome() === 'portal' ? 'step' : 'span';
  const [splitRatio, setSplitRatio] = useState(0.5);
  const containerRef = useRef<HTMLDivElement>(null);

  const pane1State: PaneState = {
    selectedId,
    selectedSpan,
    parentGroupOfSelected
  };
  const pane2State: PaneState = {
    selectedId: selectedId2,
    selectedSpan: selectedSpan2,
    parentGroupOfSelected: parentGroupOfSelected2
  };

  const closePaneButton = (
    <button
      onClick={onClearCompare}
      title="Close comparison"
      className="flex items-center rounded p-0.5 text-text-muted transition-colors hover:text-text-primary"
    >
      <X size={13} />
    </button>
  );

  if (!splitMode) {
    return (
      <PaneContent
        paneState={pane1State}
        childrenMap={childrenMap}
        isLastSpan={isLastSpan}
        showLinkCopy={showLinkCopy}
        showPortalUserBadge={showPortalUserBadge}
        emptyMessage={`Select a ${noun} to view details`}
        isSplit={false}
      />
    );
  }

  return (
    <div ref={containerRef} className="flex h-full flex-col overflow-hidden">
      {/* relative, so each pane clips absolutely positioned content. */}
      <div className="relative overflow-y-auto" style={{ flex: splitRatio }}>
        <PaneContent
          paneState={pane1State}
          childrenMap={childrenMap}
          isLastSpan={isLastSpan}
          showLinkCopy={false}
          showPortalUserBadge={showPortalUserBadge}
          emptyMessage={`Select a ${noun} to view details`}
          isSplit={true}
        />
      </div>
      <div
        className="h-1.5 shrink-0 cursor-row-resize bg-border transition-colors hover:bg-accent/40 select-none"
        onPointerDown={(e) => e.currentTarget.setPointerCapture(e.pointerId)}
        onPointerMove={(e) => {
          if (!e.currentTarget.hasPointerCapture(e.pointerId)) {
            return;
          }
          const rect = containerRef.current!.getBoundingClientRect();
          const ratio = (e.clientY - rect.top) / rect.height;
          setSplitRatio(Math.min(0.85, Math.max(0.15, ratio)));
        }}
      />
      <div
        className="relative overflow-y-auto"
        style={{ flex: 1 - splitRatio }}
      >
        <PaneContent
          paneState={pane2State}
          childrenMap={childrenMap}
          isLastSpan={isLastSpan}
          showLinkCopy={false}
          showPortalUserBadge={showPortalUserBadge}
          emptyMessage={`Select a ${noun} to compare`}
          isSplit={true}
          extraActions={closePaneButton}
        />
      </div>
    </div>
  );
}
