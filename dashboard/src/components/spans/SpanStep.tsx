import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  BarChart2,
  Bot,
  Check,
  ChevronRight,
  Clock,
  Database,
  Flag,
  ImageIcon,
  Link2,
  Table
} from 'lucide-react';

import DataTable from '@/components/DataTable';
import { formatDuration, linkifyText } from '@/utils/format';
import IOBlock from './IOBlock';
import { HttpRequest, HttpResponse } from './HttpSpan';
import { DbQuery, DbResult } from './DbSpan';
import { MessageSpan } from './MessageSpan';
import {
  spanTypeBadgeStyles,
  dbTarget,
  httpSpanMeta,
  httpStatusColor,
  llmSpanMeta,
  imageSpanLabel
} from './utils';
import { LlmInput, LlmOutput } from './LlmSpan';
import { ImageSpanView } from './ImageSpan';
import type { Span, SpanAlert } from '@/types/trace';

function alertBreachText(alert: SpanAlert): string {
  const checks = alert.checks ?? [];
  // The app already decided this alert fires: checks are context values,
  // not thresholds to evaluate.
  if (checks.length === 0) {
    return alert.label ?? '';
  }
  const prefix = alert.label ? `${alert.label}: ` : '';
  const parts = checks.map((c) =>
    c.value === undefined
      ? (c.target ?? '')
      : c.target
        ? `${c.target}: ${c.value}`
        : String(c.value)
  );
  return `${prefix}${parts.join(', ')}`;
}

function worstStatus(alerts: SpanAlert[]): 'warn' | 'error' | null {
  const triggered = alerts.filter((a) => a.status !== 'ok');
  if (triggered.length === 0) {
    return null;
  }
  return triggered.some((a) => a.status === 'error') ? 'error' : 'warn';
}

const DOT_COLORS: Partial<Record<string, { on: string; off: string }>> = {
  db: { on: 'border-info bg-info', off: 'border-info bg-bg-elevated' },
  table: {
    on: 'border-success bg-success',
    off: 'border-success bg-bg-elevated'
  },
  chart: { on: 'border-danger bg-danger', off: 'border-danger bg-bg-elevated' },
  llm: { on: 'border-accent bg-accent', off: 'border-accent bg-bg-elevated' },
  http: {
    on: 'border-warning bg-warning',
    off: 'border-warning bg-bg-elevated'
  },
  image: { on: 'border-info bg-info', off: 'border-info bg-bg-elevated' }
};

function useCopySpanLink(spanId: string) {
  const [copied, setCopied] = useState(false);
  const copy = (e: React.MouseEvent) => {
    e.stopPropagation();
    const url = `${window.location.origin}${window.location.pathname}#span-${spanId}`;
    navigator.clipboard.writeText(url);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };
  return { copied, copy };
}

export default function SpanStep({
  span,
  isLast,
  showFlag = false,
  expanded: controlledExpanded,
  onExpandedChange
}: {
  span: Span;
  isLast: boolean;
  showFlag?: boolean;
  // Controlled by comparison views; uncontrolled when omitted.
  expanded?: boolean;
  onExpandedChange?: (expanded: boolean) => void;
}) {
  const [localExpanded, setLocalExpanded] = useState(
    () => window.location.hash === `#span-${span.id}`
  );
  const expanded = controlledExpanded ?? localExpanded;
  const toggleExpanded = () => {
    if (onExpandedChange) {
      onExpandedChange(!expanded);
    } else {
      setLocalExpanded((v) => !v);
    }
  };
  const [highlighted, setHighlighted] = useState(
    () => window.location.hash === `#span-${span.id}`
  );
  const { copied, copy } = useCopySpanLink(span.id);

  useEffect(() => {
    if (!highlighted) {
      return;
    }
    const t = setTimeout(() => setHighlighted(false), 1500);
    return () => clearTimeout(t);
  }, [highlighted]);

  if (span.type === 'message') {
    return <MessageSpan span={span} isLast={isLast} showFlag={showFlag} />;
  }

  const dotColors = DOT_COLORS[span.type];
  const hasDetail = span.input !== null || span.output !== null;
  const httpMeta = span.type === 'http' ? httpSpanMeta(span) : null;
  const llmMeta = span.type === 'llm' ? llmSpanMeta(span) : null;
  const imgLabel = span.type === 'image' ? imageSpanLabel(span) : null;

  return (
    <div className="flex gap-4">
      <div className="flex w-8 flex-col items-center pt-3.5">
        {showFlag ? (
          <div className="shrink-0 rounded-full bg-success p-1.5">
            <Flag size={11} className="fill-text-inverse text-text-inverse" />
          </div>
        ) : (
          <div
            className={`h-2.5 w-2.5 shrink-0 rounded-full border-2 transition-colors ${
              expanded
                ? (dotColors?.on ?? 'border-text-muted bg-text-muted')
                : (dotColors?.off ?? 'border-border bg-bg-elevated')
            }`}
          />
        )}
        {!isLast && (
          <div className="mt-1.5 w-0 flex-1 border-l border-border/50" />
        )}
      </div>

      <div className={`min-w-0 flex-1 ${!isLast ? 'pb-4' : ''}`}>
        <div
          className={`rounded-control transition-colors duration-700 ${highlighted ? 'bg-accent/10' : ''}`}
        >
          <div
            className={`group -mx-2 flex items-center rounded-control ${!highlighted ? 'hover:bg-bg-elevated' : ''}`}
          >
            <button
              className="flex min-w-0 flex-1 items-center gap-2 px-2 py-1.5 text-left disabled:cursor-default"
              onClick={toggleExpanded}
              disabled={!hasDetail}
            >
              {hasDetail && (
                <ChevronRight
                  size={13}
                  className={`shrink-0 text-text-muted transition-transform ${expanded ? 'rotate-90' : ''}`}
                />
              )}
              <span
                className={`text-sm font-medium text-text-primary ${!hasDetail ? 'pl-[21px]' : ''}`}
              >
                {span.name}
              </span>
              {span.type === 'db' ? (
                <span className="flex items-center gap-1.5 text-xs text-info">
                  <Database size={13} />
                  {span.metadata?.queryType === 'sql'
                    ? dbTarget(span)
                      ? `SQL · ${dbTarget(span)}`
                      : 'SQL'
                    : (dbTarget(span) ?? 'db')}
                </span>
              ) : span.type === 'table' ? (
                <Table size={14} className="shrink-0 text-warning" />
              ) : span.type === 'chart' ? (
                <BarChart2 size={14} className="shrink-0 text-danger" />
              ) : llmMeta ? (
                <span className="flex items-center gap-1.5 text-xs text-accent">
                  <Bot size={13} />
                  {llmMeta.provider || llmMeta.model
                    ? [llmMeta.provider, llmMeta.model]
                        .filter(Boolean)
                        .join(' · ')
                    : 'LLM'}
                </span>
              ) : span.type === 'image' ? (
                <span className="flex items-center gap-1.5 text-xs text-text-secondary">
                  <ImageIcon size={13} />
                  {imgLabel ?? 'image'}
                </span>
              ) : httpMeta ? (
                <span className="flex min-w-0 items-center gap-2 font-mono text-xs">
                  <span className="shrink-0 font-bold text-accent">
                    {httpMeta.method}
                  </span>
                  <span className="truncate text-text-secondary">
                    {httpMeta.url}
                  </span>
                  {httpMeta.status !== null && (
                    <span
                      className={`shrink-0 font-bold ${httpStatusColor(httpMeta.status)}`}
                    >
                      {httpMeta.status}
                    </span>
                  )}
                </span>
              ) : (
                <span
                  className={`rounded-control px-2 py-0.5 text-xs ${spanTypeBadgeStyles[span.type]}`}
                >
                  {span.type}
                </span>
              )}
              {(() => {
                const status = span.alerts && worstStatus(span.alerts);
                if (!status) {
                  return null;
                }
                return (
                  <span
                    className={`flex items-center gap-1 text-xs font-medium ${status === 'error' ? 'text-danger' : 'text-warning'}`}
                  >
                    <AlertTriangle size={11} />
                    {status}
                  </span>
                );
              })()}
            </button>
            {span.durationMs !== null && (
              <span className="flex items-center gap-1 text-xs tabular-nums text-text-muted">
                <Clock size={11} />
                {formatDuration(span.durationMs)}
              </span>
            )}
            <button
              onClick={copy}
              className="mr-2 shrink-0 rounded p-0.5 text-text-muted opacity-0 transition-opacity group-hover:opacity-100 hover:text-text-primary"
              title="Copy link to span"
            >
              {copied ? <Check size={12} /> : <Link2 size={12} />}
            </button>
          </div>

          {expanded && (
            <div className="mt-2 pl-[21px]">
              {span.description && (
                <p className="mb-3 text-sm text-text-secondary">
                  {linkifyText(
                    span.description,
                    'underline hover:opacity-80 text-text-secondary'
                  )}
                </p>
              )}
              {span.alerts
                ?.filter((a) => a.status !== 'ok')
                .map((a, i) => (
                  <div
                    key={i}
                    className={`mb-2 flex items-center gap-2 rounded px-3 py-2 text-xs ${a.status === 'error' ? 'bg-danger-muted text-danger' : 'bg-warning-muted text-warning'}`}
                  >
                    <AlertTriangle size={12} className="shrink-0" />
                    <span>
                      <span className="font-medium capitalize">
                        {a.status}:
                      </span>{' '}
                      {alertBreachText(a)}
                    </span>
                  </div>
                ))}
              {span.type === 'db' ? (
                <div className="space-y-4">
                  {span.input !== null && (
                    <DbQuery
                      input={span.input}
                      isSql={span.metadata?.queryType === 'sql'}
                      showLabel={span.output !== null}
                    />
                  )}
                  {span.output !== null && (
                    <DbResult
                      output={span.output}
                      showLabel={span.input !== null}
                    />
                  )}
                </div>
              ) : span.type === 'llm' ? (
                <div className="space-y-7">
                  {span.input !== null && (
                    <LlmInput
                      data={span.input}
                      showLabel={span.output !== null}
                    />
                  )}
                  {span.output !== null && (
                    <LlmOutput
                      data={span.output}
                      showLabel={span.input !== null}
                    />
                  )}
                </div>
              ) : span.type === 'image' ? (
                <div className="space-y-7">
                  {span.input !== null && (
                    <ImageSpanView
                      data={span.input}
                      showLabel={span.output !== null}
                      labelType="input"
                    />
                  )}
                  {span.output !== null && (
                    <ImageSpanView
                      data={span.output}
                      showLabel={span.input !== null}
                      labelType="output"
                    />
                  )}
                </div>
              ) : (
                <div className="space-y-7">
                  {span.input !== null && (
                    <div>
                      {span.type === 'http' ? (
                        <HttpRequest data={span.input} />
                      ) : (
                        <IOBlock type="input" showLabel={span.output !== null}>
                          <DataTable data={span.input} />
                        </IOBlock>
                      )}
                    </div>
                  )}
                  {span.output !== null && (
                    <div>
                      {span.type === 'http' ? (
                        <HttpResponse data={span.output} />
                      ) : (
                        <IOBlock type="output" showLabel={span.input !== null}>
                          <DataTable data={span.output} />
                        </IOBlock>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
