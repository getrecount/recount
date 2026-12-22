import { useState } from 'react';
import {
  AlertTriangle,
  BarChart2,
  Bot,
  Braces,
  ChevronRight,
  Database,
  Flag,
  Globe,
  ImageIcon,
  Layers,
  PanelBottom,
  Table,
  type LucideIcon
} from 'lucide-react';

import { Tooltip } from '../Tooltip';
import { formatDuration } from '@/utils/format';
import { groupDuration, httpSpanMeta, llmSpanMeta } from './utils';
import type {
  MessageSpanOutput,
  Span,
  SpanAlert,
  SpanType
} from '@/types/trace';

export function worstStatus(alerts: SpanAlert[]): 'warn' | 'error' | null {
  const triggered = alerts.filter((a) => a.status !== 'ok');
  if (triggered.length === 0) {
    return null;
  }
  return triggered.some((a) => a.status === 'error') ? 'error' : 'warn';
}

export function SpanIcon({ span, isLast }: { span: Span; isLast: boolean }) {
  if (isLast) {
    return <Flag size={12} className="text-success" />;
  }
  const httpMeta = span.type === 'http' ? httpSpanMeta(span) : null;
  const llmMeta = span.type === 'llm' ? llmSpanMeta(span) : null;
  if (span.type === 'db') {
    return <Database size={12} className="text-info" />;
  }
  if (span.type === 'table') {
    return <Table size={12} className="text-success" />;
  }
  if (span.type === 'chart') {
    return <BarChart2 size={12} className="text-danger" />;
  }
  if (span.type === 'image') {
    return <ImageIcon size={12} className="text-info" />;
  }
  if (span.type === 'group') {
    return <Layers size={12} className="text-text-muted" />;
  }
  if (llmMeta) {
    return <Bot size={12} className="text-accent" />;
  }
  if (httpMeta) {
    return (
      <span className="font-mono text-[10px] font-bold text-warning">
        {httpMeta.method}
      </span>
    );
  }
  return null;
}

// Every non-message type gets an icon, so all rows line up.
const TYPE_STYLES: Record<
  Exclude<SpanType, 'message'>,
  { icon: LucideIcon; text: string }
> = {
  json: { icon: Braces, text: 'text-text-muted' },
  table: { icon: Table, text: 'text-success' },
  http: { icon: Globe, text: 'text-warning' },
  chart: { icon: BarChart2, text: 'text-danger' },
  llm: { icon: Bot, text: 'text-accent' },
  image: { icon: ImageIcon, text: 'text-info' },
  db: { icon: Database, text: 'text-info' },
  group: { icon: Layers, text: 'text-text-muted' }
};

const STATUS_TEXT = { warn: 'text-warning', error: 'text-danger' } as const;

// Only the dot marks a warning or error, so a run with several doesn't turn
// the tree yellow.
const MESSAGE_LEVEL_STYLES = {
  info: { text: 'text-text-secondary', dot: 'bg-info' },
  warn: { text: 'text-text-primary', dot: 'bg-warning' },
  error: { text: 'text-text-primary', dot: 'bg-danger' }
} as const;

// The rail node paints --row-bg over --tree-bg to mask the rail line behind
// it. Classes are spelled out in full for Tailwind.
const ROW_BASE =
  'relative grid w-full grid-cols-[20px_minmax(0,1fr)_auto] items-center gap-x-2.5 rounded-control px-2.5 text-left text-[13px] transition-colors bg-[var(--row-bg)]';
const ROW_IDLE =
  '[--row-bg:transparent] text-text-secondary hover:[--row-bg:color-mix(in_srgb,var(--color-text-primary)_4%,transparent)] hover:text-text-primary';
const ROW_SELECTED =
  '[--row-bg:var(--color-bg-elevated)] font-medium text-text-primary';
const NODE_BG =
  '[background:linear-gradient(var(--row-bg),var(--row-bg)),var(--tree-bg,var(--color-bg-surface))]';
const NODE_BG_TINTED =
  '[background:linear-gradient(color-mix(in_srgb,currentColor_20%,transparent),color-mix(in_srgb,currentColor_20%,transparent)),linear-gradient(var(--row-bg),var(--row-bg)),var(--tree-bg,var(--color-bg-surface))]';

// The rail is drawn by the list container; nested groups draw their own.
export const RAIL =
  'relative flex flex-col before:absolute before:left-5 before:w-px before:bg-border-strong';
const CHILD_RAIL =
  'relative ml-[22px] flex flex-col before:absolute before:left-5 before:top-0 before:bottom-3.5 before:w-px before:bg-border';

function rowClass(selected: boolean) {
  return `${ROW_BASE} ${selected ? ROW_SELECTED : ROW_IDLE}`;
}

function SpanNode({
  span,
  isLast,
  alertStatus,
  selected,
  nested
}: {
  span: Span;
  isLast: boolean;
  alertStatus: 'warn' | 'error' | null;
  selected: boolean;
  nested: boolean;
}) {
  const size = nested ? 'ml-0.5 size-4' : 'size-5';
  const iconSize = nested ? 10 : 12;
  if (isLast) {
    return (
      <span
        className={`relative z-10 grid shrink-0 place-items-center rounded-full border border-success bg-success text-text-inverse ${size}`}
      >
        <Flag size={iconSize} />
      </span>
    );
  }
  const style = TYPE_STYLES[span.type as Exclude<SpanType, 'message'>];
  const Icon = alertStatus ? AlertTriangle : style.icon;
  const text = alertStatus ? STATUS_TEXT[alertStatus] : style.text;
  return (
    <span
      className={`relative z-10 grid shrink-0 place-items-center rounded-full border transition-colors ${size} ${text} ${
        selected || alertStatus
          ? `border-current ${NODE_BG_TINTED}`
          : `border-border-strong ${NODE_BG}`
      }`}
    >
      <Icon size={iconSize} />
    </span>
  );
}

// A share bar, not a waterfall: spans have no start time.
function DurationMeta({
  durationMs,
  totalMs,
  hot,
  hideOnHover
}: {
  durationMs: number | null;
  totalMs?: number;
  hot: boolean;
  hideOnHover: boolean;
}) {
  if (durationMs === null) {
    return null;
  }
  const share = totalMs ? Math.min(durationMs / totalMs, 1) : null;
  return (
    <span
      className={`flex items-center gap-2 font-mono text-xs font-normal tabular-nums ${hot ? 'text-text-primary' : 'text-text-muted'} ${hideOnHover ? 'group-hover/span-row:opacity-0' : ''}`}
    >
      {share !== null && (
        <span
          aria-hidden
          className="h-1 w-10 overflow-hidden rounded-full bg-text-primary/[0.07]"
        >
          <span
            data-testid="duration-share"
            className={`block h-full rounded-full ${hot ? 'bg-accent' : 'bg-accent/45'}`}
            style={{ width: `${Math.max(share * 100, 4)}%` }}
          />
        </span>
      )}
      {formatDuration(durationMs)}
    </span>
  );
}

function CompareButton({
  spanId,
  onSelectCompare
}: {
  spanId: string;
  onSelectCompare: (id: string) => void;
}) {
  return (
    <button
      onClick={(e) => {
        e.stopPropagation();
        onSelectCompare(spanId);
      }}
      title="Compare in split view"
      className="absolute right-1.5 top-1/2 z-10 -translate-y-1/2 rounded p-0.5 text-text-muted opacity-0 transition-opacity hover:text-text-primary group-hover/span-row:opacity-100"
    >
      <PanelBottom size={12} />
    </button>
  );
}

export function MessageSpanListItem({
  span,
  nested = false,
  isLast = false
}: {
  span: Span & { type: 'message' };
  nested?: boolean;
  isLast?: boolean;
}) {
  const [expanded, setExpanded] = useState(false);
  const out = span.output as MessageSpanOutput | null;
  const level = out?.level ?? 'info';
  const { text, dot } = MESSAGE_LEVEL_STYLES[level];
  return (
    <button
      id={`span-${span.id}`}
      className={`${rowClass(false)} ${isLast ? 'py-[5px]' : 'py-[3px]'}`}
      onClick={() => setExpanded((v) => !v)}
      aria-expanded={expanded}
    >
      {/* A trace ends on the flag whatever its last span is. */}
      {isLast ? (
        <SpanNode
          span={span}
          isLast
          alertStatus={null}
          selected={false}
          nested={nested}
        />
      ) : (
        <span
          className={`relative z-10 size-[7px] justify-self-center rounded-full shadow-[0_0_0_3px_var(--tree-bg,var(--color-bg-surface))] ${dot} ${nested ? 'ml-0.5' : ''}`}
        />
      )}
      <span
        className={`text-[12.5px] ${expanded ? 'whitespace-normal break-words' : 'truncate'}`}
      >
        <span className={text}>{span.name}</span>
        {out?.text && <span className="text-text-muted"> · {out.text}</span>}
      </span>
    </button>
  );
}

export function SpanListItem({
  span,
  selectedId,
  onSelect,
  onSelectCompare,
  isLast = false,
  nested = false,
  hot = false,
  totalMs
}: {
  span: Span;
  selectedId: string | null;
  onSelect: (id: string) => void;
  onSelectCompare?: (id: string) => void;
  isLast?: boolean;
  nested?: boolean;
  hot?: boolean;
  totalMs?: number;
}) {
  const isSelected = selectedId === span.id;
  const alertStatus = span.alerts ? worstStatus(span.alerts) : null;
  const httpMeta = span.type === 'http' ? httpSpanMeta(span) : null;
  // Nested rows are too narrow; the tooltip carries the method.
  const showMethod = !!httpMeta && !nested;

  return (
    <div id={`span-${span.id}`} className="group/span-row relative">
      <button
        className={`${rowClass(isSelected)} py-[5px]`}
        onClick={() => onSelect(span.id)}
      >
        <SpanNode
          span={span}
          isLast={isLast}
          alertStatus={alertStatus}
          selected={isSelected}
          nested={nested}
        />
        <span className="flex min-w-0 items-center gap-1.5">
          {showMethod && (
            <span className="shrink-0 font-mono text-[11px] font-semibold text-warning">
              {httpMeta.method}
            </span>
          )}
          <Tooltip
            label={httpMeta ? `${httpMeta.method} ${span.name}` : span.name}
            className="min-w-0 flex-1"
          >
            <span className="block truncate">{span.name}</span>
          </Tooltip>
        </span>
        {!isLast && (
          <DurationMeta
            durationMs={span.durationMs}
            totalMs={totalMs}
            hot={hot}
            hideOnHover={!!onSelectCompare}
          />
        )}
      </button>
      {onSelectCompare && (
        <CompareButton spanId={span.id} onSelectCompare={onSelectCompare} />
      )}
    </div>
  );
}

function descendantsOf(
  children: Span[],
  childrenMap?: Map<number, Span[]>
): Span[] {
  return children.flatMap((c) =>
    c.type === 'group' && childrenMap
      ? [c, ...descendantsOf(childrenMap.get(c.order) ?? [], childrenMap)]
      : [c]
  );
}

function childrenStatus(children: Span[]): 'warn' | 'error' | null {
  let worst: 'warn' | 'error' | null = null;
  for (const c of children) {
    const status =
      c.type === 'message'
        ? ((c.output as MessageSpanOutput | null)?.level ?? 'info')
        : c.alerts
          ? worstStatus(c.alerts)
          : null;
    if (status === 'error') {
      return 'error';
    }
    if (status === 'warn') {
      worst = 'warn';
    }
  }
  return worst;
}

type TreeProps = {
  selectedId: string | null;
  onSelect: (id: string) => void;
  onSelectCompare?: (id: string) => void;
  childrenMap?: Map<number, Span[]>;
  hotIds?: Set<string>;
  totalMs?: number;
};

export function SpanTreeRow({
  span,
  isLast = false,
  nested = false,
  ...tree
}: TreeProps & { span: Span; isLast?: boolean; nested?: boolean }) {
  if (span.type === 'message') {
    return (
      <MessageSpanListItem
        span={span as Span & { type: 'message' }}
        nested={nested}
        isLast={isLast}
      />
    );
  }
  if (span.type === 'group') {
    return (
      <SpanGroupItem
        {...tree}
        span={span}
        children={tree.childrenMap?.get(span.order) ?? []}
        isLast={isLast}
        nested={nested}
      />
    );
  }
  return (
    <SpanListItem
      span={span}
      selectedId={tree.selectedId}
      onSelect={tree.onSelect}
      onSelectCompare={tree.onSelectCompare}
      isLast={isLast}
      nested={nested}
      hot={!!tree.hotIds?.has(span.id)}
      totalMs={tree.totalMs}
    />
  );
}

export function SpanGroupItem({
  span,
  children,
  isLast = false,
  nested = false,
  ...tree
}: TreeProps & {
  span: Span;
  children: Span[];
  isLast?: boolean;
  nested?: boolean;
}) {
  const { selectedId, onSelect, onSelectCompare, childrenMap } = tree;
  const isSelected = selectedId === span.id;
  const descendants = descendantsOf(children, childrenMap);
  const [expanded, setExpanded] = useState(() => {
    const hashId = window.location.hash.slice('#span-'.length);
    return (
      isSelected ||
      descendants.some((c) => c.id === selectedId || c.id === hashId)
    );
  });
  const status = childrenStatus(descendants);

  return (
    <div>
      <div id={`span-${span.id}`} className="group/span-row relative">
        <button
          className={`${rowClass(isSelected)} py-[5px]`}
          onClick={() => {
            setExpanded((v) => !v);
            onSelect(span.id);
          }}
          aria-expanded={expanded}
        >
          <SpanNode
            span={span}
            isLast={isLast}
            alertStatus={null}
            selected={isSelected}
            nested={nested}
          />
          <span className="flex min-w-0 items-center gap-1.5">
            <Tooltip label={span.name} className="min-w-0">
              <span className="block truncate">{span.name}</span>
            </Tooltip>
            <ChevronRight
              size={11}
              className={`shrink-0 text-text-muted transition-transform ${expanded ? 'rotate-90' : ''}`}
            />
            {!expanded && children.length > 0 && (
              <span
                className={`shrink-0 rounded px-1.5 font-mono text-[10px] font-normal leading-4 text-text-muted ${isSelected ? 'bg-bg-surface' : 'bg-bg-elevated'}`}
              >
                {children.length}
              </span>
            )}
            {!expanded && status && (
              <AlertTriangle
                size={11}
                aria-label={`Contains ${status}`}
                className={`shrink-0 ${STATUS_TEXT[status]}`}
              />
            )}
          </span>
          <DurationMeta
            durationMs={groupDuration(span, children, childrenMap)}
            totalMs={tree.totalMs}
            hot={!!tree.hotIds?.has(span.id)}
            hideOnHover={!!onSelectCompare}
          />
        </button>
        {onSelectCompare && (
          <CompareButton spanId={span.id} onSelectCompare={onSelectCompare} />
        )}
      </div>
      {expanded && children.length > 0 && (
        <div className={CHILD_RAIL}>
          {children.map((child) => (
            <SpanTreeRow
              key={child.id}
              {...tree}
              onSelectCompare={undefined}
              span={child}
              nested
            />
          ))}
        </div>
      )}
    </div>
  );
}
