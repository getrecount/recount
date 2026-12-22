import {
  AlertCircle,
  AlertTriangle,
  TrendingDown,
  TrendingUp
} from 'lucide-react';

import EnvironmentBadge from '@/components/EnvironmentBadge';
import { formatDuration, formatRelativeTime } from '@/utils/format';
import type { TraceGroup } from '@/types/traceGroup';

// Direction only matters for errors/warns; total's arrow stays neutral.
// `accentColor` tints the value itself once non-zero.
function TrendValue({
  value,
  previous,
  tone,
  accentColor
}: {
  value: number;
  previous: number;
  tone: 'neutral' | 'bad-if-up';
  accentColor?: string;
}) {
  const delta = value - previous;
  const deltaColor =
    tone === 'bad-if-up' && delta !== 0
      ? delta > 0
        ? 'text-danger'
        : 'text-success'
      : 'text-text-muted';
  const valueColor =
    accentColor && value > 0 ? accentColor : 'text-text-primary';
  return (
    <span className="flex items-center justify-end gap-1">
      <span className={`text-sm font-medium ${valueColor}`}>
        {value.toLocaleString()}
      </span>
      {delta !== 0 && (
        <span className={`flex items-center gap-0.5 text-[11px] ${deltaColor}`}>
          {delta > 0 ? <TrendingUp size={11} /> : <TrendingDown size={11} />}
          {Math.abs(delta).toLocaleString()}
        </span>
      )}
    </span>
  );
}

const statCols = 'flex shrink-0 items-center gap-6';
// Kept on every row, empty when healthy, so columns line up.
const iconCol = 'flex w-4 shrink-0 justify-center';

export default function TraceGroupTable({
  groups,
  onRowClick,
  showIssues = false
}: {
  groups: TraceGroup[];
  onRowClick: (group: TraceGroup) => void;
  // For lists picked for their issues. Off for full lists, where a days-old
  // issue would read as current.
  showIssues?: boolean;
}) {
  return (
    <div className="card overflow-hidden">
      <div className="flex items-center gap-3 border-b border-border px-4 py-3 text-xs font-medium text-text-muted">
        {showIssues && <div className={iconCol} />}
        <div className="min-w-0 flex-1">Name</div>
        <div className={statCols}>
          <div className="w-28 text-right">Last seen</div>
          <div className="w-14 text-right">Total</div>
          <div className="w-14 text-right">Errors</div>
          <div className="w-14 text-right">Warns</div>
        </div>
      </div>
      <div>
        {groups.map((g) => (
          <div
            key={`${g.name} ${g.environment ?? ''}`}
            onClick={() => onRowClick(g)}
            className="flex cursor-pointer items-center gap-3 border-b border-border px-4 py-3.5 transition-colors last:border-0 hover:bg-bg-elevated/60"
          >
            {showIssues && (
              <div className={`${iconCol} self-start pt-[3px]`}>
                {g.errorCount > 0 ? (
                  <AlertCircle size={14} className="text-danger" />
                ) : g.warnCount > 0 ? (
                  <AlertTriangle size={14} className="text-warning" />
                ) : null}
              </div>
            )}
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="truncate text-sm font-medium text-text-primary">
                  {g.name}
                </span>
                {g.environment && (
                  <EnvironmentBadge environment={g.environment} />
                )}
              </div>
              {showIssues && g.topReason && (
                <p className="mt-0.5 truncate text-sm text-text-secondary">
                  {g.topReason}
                </p>
              )}
              <div className="mt-1.5 flex items-center gap-2 text-xs text-text-muted">
                <span>P50 {formatDuration(g.p50DurationMs)}</span>
                <span className="text-border-strong">&middot;</span>
                <span>P95 {formatDuration(g.p95DurationMs)}</span>
              </div>
            </div>
            <div className={statCols}>
              <div className="w-28 whitespace-nowrap text-right text-sm text-text-secondary">
                {formatRelativeTime(g.lastSeen)}
              </div>
              <div className="w-14">
                <TrendValue
                  value={g.total}
                  previous={g.trend.total}
                  tone="neutral"
                />
              </div>
              <div className="w-14">
                <TrendValue
                  value={g.errorCount}
                  previous={g.trend.errorCount}
                  tone={showIssues ? 'bad-if-up' : 'neutral'}
                  accentColor={showIssues ? 'text-danger' : undefined}
                />
              </div>
              <div className="w-14">
                <TrendValue
                  value={g.warnCount}
                  previous={g.trend.warnCount}
                  tone={showIssues ? 'bad-if-up' : 'neutral'}
                  accentColor={showIssues ? 'text-warning' : undefined}
                />
              </div>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
