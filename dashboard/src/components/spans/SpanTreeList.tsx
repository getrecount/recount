import { RAIL, SpanTreeRow } from './SpanList';
import { groupDuration } from './utils';
import type { Span } from '@/types/trace';

// The slowest span and its ancestor groups. Skips the last span, whose row
// shows no duration; needs at least two candidates.
function hotPath(
  topLevel: Span[],
  childrenMap: Map<number, Span[]>
): Set<string> {
  let bestMs = -1;
  let bestPath: string[] = [];
  let candidates = 0;
  const walk = (spans: Span[], ancestors: string[]) => {
    for (const s of spans) {
      if (s.type === 'group') {
        walk(childrenMap.get(s.order) ?? [], [...ancestors, s.id]);
      } else if (s.type !== 'message' && s.durationMs !== null) {
        candidates++;
        if (s.durationMs > bestMs) {
          bestMs = s.durationMs;
          bestPath = [...ancestors, s.id];
        }
      }
    }
  };
  const last = topLevel[topLevel.length - 1];
  walk(last && last.type !== 'group' ? topLevel.slice(0, -1) : topLevel, []);
  return new Set(candidates >= 2 ? bestPath : []);
}

// Summed as the tree shows it, so the rows' bars share one whole. Undefined
// when nothing is timed.
function treeTotalMs(
  topLevel: Span[],
  childrenMap: Map<number, Span[]>
): number | undefined {
  let total = 0;
  for (const s of topLevel) {
    const ms =
      s.type === 'group'
        ? groupDuration(s, childrenMap.get(s.order) ?? [], childrenMap)
        : s.type === 'message'
          ? null
          : s.durationMs;
    total += ms ?? 0;
  }
  return total > 0 ? total : undefined;
}

export function SpanTreeList({
  topLevel,
  childrenMap,
  selectedId,
  onSelect,
  onSelectCompare,
  isPortalUser = false
}: {
  topLevel: Span[];
  childrenMap: Map<number, Span[]>;
  selectedId: string | null;
  onSelect: (id: string) => void;
  onSelectCompare?: (id: string) => void;
  isPortalUser?: boolean;
}) {
  const hotIds = hotPath(topLevel, childrenMap);
  const totalMs = treeTotalMs(topLevel, childrenMap);

  return (
    <div
      className={`mx-2 py-1 ${topLevel.length > 1 ? `${RAIL} before:top-[19px] before:bottom-[19px]` : ''}`}
    >
      {topLevel.length === 0 &&
        (isPortalUser ? (
          <div className="mx-0.5 my-2 rounded-control border border-border bg-bg-elevated px-3 py-2.5">
            <p className="text-xs font-medium text-text-secondary">
              No visible spans
            </p>
            <p className="mt-0.5 text-xs text-text-muted">
              The project owner controls which spans are shared with portal
              users.
            </p>
          </div>
        ) : (
          <p className="px-2.5 py-3 text-xs text-text-muted">
            No spans recorded.
          </p>
        ))}

      {topLevel.map((span, i) => (
        <SpanTreeRow
          key={span.id}
          span={span}
          isLast={i === topLevel.length - 1}
          selectedId={selectedId}
          onSelect={onSelect}
          onSelectCompare={onSelectCompare}
          childrenMap={childrenMap}
          hotIds={hotIds}
          totalMs={totalMs}
        />
      ))}
    </div>
  );
}
