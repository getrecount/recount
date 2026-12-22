import { type ReactNode } from 'react';
import { Clock } from 'lucide-react';

import { formatDuration } from '@/utils/format';
import {
  dbTarget,
  httpMethodChip,
  httpSpanMeta,
  httpStatusChip
} from './utils';
import type { Span } from '@/types/trace';

function Chip({ tone, children }: { tone: string; children: React.ReactNode }) {
  return (
    <span
      className={`shrink-0 rounded-control px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-wide ${tone}`}
    >
      {children}
    </span>
  );
}

function Target({ value }: { value: string }) {
  return (
    <span className="truncate font-mono text-xs text-text-secondary">
      {value}
    </span>
  );
}

// A function rather than a component so callers get `null` for an empty row;
// an element is always truthy.
export function spanMetaRow(span: Span): ReactNode {
  const http = span.type === 'http' ? httpSpanMeta(span) : null;
  const dbCollection = span.type === 'db' ? dbTarget(span) : null;
  const dbQueryType =
    span.type === 'db' && span.metadata?.queryType
      ? String(span.metadata.queryType).toUpperCase()
      : null;

  const hasHttp = !!http && (!!http.url || !!http.method);
  const hasDb = !!(dbCollection || dbQueryType);
  const duration =
    span.durationMs !== null ? formatDuration(span.durationMs) : null;

  if (!hasHttp && !hasDb && duration === null) {
    return null;
  }

  return (
    <div className="flex min-w-0 items-center gap-2">
      {hasHttp && (
        <>
          {http.method && (
            <Chip tone={httpMethodChip(http.method)}>{http.method}</Chip>
          )}
          {http.url && <Target value={http.url} />}
          {http.status !== null && (
            <Chip tone={httpStatusChip(http.status)}>{http.status}</Chip>
          )}
        </>
      )}
      {hasDb && (
        <>
          {dbQueryType && (
            <Chip tone="bg-success-muted text-success">{dbQueryType}</Chip>
          )}
          {dbCollection && <Target value={dbCollection} />}
        </>
      )}
      {duration !== null && (
        <span className="ml-auto flex shrink-0 items-center gap-1 pl-2 text-xs tabular-nums text-text-muted">
          <Clock size={11} />
          {duration}
        </span>
      )}
    </div>
  );
}
