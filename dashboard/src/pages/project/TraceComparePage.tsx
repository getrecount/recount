import { useEffect, useMemo, useRef, useState } from 'react';
import { format, formatDistanceToNowStrict, parseISO } from 'date-fns';
import { useAuth } from '@/auth';
import { useTraceWord } from '@/hooks/useTraceWord';
import { useSearch } from '@tanstack/react-router';
import { useQuery } from '@tanstack/react-query';
import {
  ArrowDown,
  ArrowLeftRight,
  ArrowUpRight,
  ChevronRight,
  GitCompareArrows,
  Layers,
  TriangleAlert
} from 'lucide-react';

import Badge, { type BadgeVariant } from '@/components/Badge';
import EmptyState from '@/components/EmptyState';
import PageHeader, { PageBody, SectionHeader } from '@/components/PageHeader';
import ErrorMessage from '@/components/ErrorMessage';
import Skeleton from '@/components/Skeleton';
import { MessageSpan } from '@/components/spans/MessageSpan';
import { SpanContent } from '@/components/spans/SpanDetail';
import SpanStep from '@/components/spans/SpanStep';
import { ApiError } from '@/api/client';
import { getTrace } from '@/api/traces';
import { queryKeys } from '@/api/queryKeys';
import { useResolvedTeamId } from '@/contexts/TeamContext';
import { useRouteSlugs } from '@/contexts/PortalBrandingContext';
import { useTraceMemory } from '@/hooks/useTraceMemory';
import { usePortalAwareNav } from '@/hooks/usePortalAwareNav';
import type { Span, TraceDetail } from '@/types/trace';
import { formatDuration, isRedacted } from '@/utils/format';
import { useProject } from '@/hooks/useTraceData';
import {
  diffTraces,
  numericDelta,
  type FieldChange,
  type SpanPair,
  type TraceDiff
} from '@/utils/traceDiff';
import {
  diffWords,
  findOutcome,
  highlightTableChanges,
  humanValue,
  isTableLike,
  stepResult,
  summariseChange,
  type ChangeSummary,
  type Fact,
  type StepResult,
  type SummaryLine,
  type Tone
} from '@/utils/traceSummary';

export type TraceCompareSearch = {
  a?: string;
  b?: string;
};

export function validateTraceCompareSearch(
  search: Record<string, unknown>
): TraceCompareSearch {
  const nonEmpty = (v: unknown) => (typeof v === 'string' && v ? v : undefined);
  return { a: nonEmpty(search.a), b: nonEmpty(search.b) };
}

// Same endpoint and query key as the trace detail page, so portal scoping
// applies identically and the cache is shared.
function useCompareTrace(traceId: string | undefined) {
  const { projectSlug, portalSlug } = useRouteSlugs();
  const teamId = useResolvedTeamId();
  const { getToken } = useAuth();

  return useQuery({
    queryKey: queryKeys.trace(
      teamId!,
      projectSlug!,
      portalSlug,
      traceId!,
      false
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
        false,
        portalSlug,
        signal
      );
    },
    enabled: !!teamId && !!projectSlug && !!traceId,
    // A 404 means expired or out of scope; retrying won't help.
    retry: (count, err) =>
      !(err instanceof ApiError && err.status === 404) && count < 2
  });
}

type MatchedPair = Extract<SpanPair, { a: Span; b: Span }>;

function pairName(p: SpanPair): string {
  return p.kind === 'onlyB' ? p.b.name : p.a.name;
}

function pairId(p: SpanPair): string {
  if (p.kind === 'onlyA') {
    return `a:${p.a.id}`;
  }
  if (p.kind === 'onlyB') {
    return `b:${p.b.id}`;
  }
  return `${p.a.id}:${p.b.id}`;
}

function rowAnchor(p: SpanPair): string {
  return `compare-${pairId(p)}`;
}

function plural(n: number, word: string): string {
  return `${n.toLocaleString()} ${word}${n === 1 ? '' : 's'}`;
}

// --- Shared pieces -----------------------------------------------------------

// Run colours avoid amber, red and green, which mean changed, removed and added.
const sideTag = {
  A: 'bg-run-a',
  B: 'bg-run-b'
} as const;

const runColumn = {
  A: 'bg-run-a/[0.06]',
  B: 'bg-run-b/[0.06]'
} as const;

function SideTag({ side }: { side: 'A' | 'B' }) {
  return (
    <span
      className={`inline-flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-[3px] text-[10px] font-semibold text-white ${sideTag[side]}`}
    >
      {side}
    </span>
  );
}

const toneText: Record<Tone, string> = {
  ok: 'text-success',
  warn: 'text-warning',
  error: 'text-danger'
};

function WordDiff({ parts }: { parts: ReturnType<typeof diffWords> }) {
  return (
    <>
      {parts.map((p, i) =>
        p.op === 'same' ? (
          <span key={i}>{p.text}</span>
        ) : p.op === 'removed' ? (
          <del
            key={i}
            className="rounded-[3px] bg-danger/15 px-0.5 text-danger decoration-danger/50"
          >
            {p.text}
          </del>
        ) : (
          <ins
            key={i}
            className="rounded-[3px] bg-success/15 px-0.5 text-success no-underline"
          >
            {p.text}
          </ins>
        )
      )}
    </>
  );
}

function SummaryLineView({ line }: { line: SummaryLine }) {
  if (line.kind === 'note') {
    return (
      <span className="flex items-center gap-2 text-text-secondary">
        <span className="h-1 w-1 shrink-0 rounded-full bg-text-muted" />
        {line.text}
      </span>
    );
  }
  if (line.kind === 'text') {
    return (
      <span className="leading-relaxed text-text-secondary">
        {line.label && (
          <span className="mr-1.5 text-text-muted">{line.label}</span>
        )}
        <WordDiff parts={line.parts} />
      </span>
    );
  }
  return (
    <span className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
      <span className="text-text-muted">{line.label}</span>
      <span className="inline-flex items-baseline gap-1.5 font-mono text-[13px]">
        <span
          className={line.aTone ? toneText[line.aTone] : 'text-text-secondary'}
        >
          {line.a}
        </span>
        <span className="text-text-muted">→</span>
        <span
          className={`font-medium ${line.bTone ? toneText[line.bTone] : 'text-text-primary'}`}
        >
          {line.b}
        </span>
      </span>
      {line.delta && <Badge label={line.delta} variant="neutral" />}
    </span>
  );
}

function SummaryLines({ summary }: { summary: ChangeSummary }) {
  return (
    <ul className="flex flex-col gap-2 text-sm">
      {summary.lines.map((line, i) => (
        <li key={i}>
          <SummaryLineView line={line} />
        </li>
      ))}
      {summary.hidden > 0 && (
        <li className="text-text-muted">+{summary.hidden} more</li>
      )}
    </ul>
  );
}

// --- Raw view ----------------------------------------------------------------

const MAX_RAW_VALUE = 120;

function rawValue(v: unknown): string {
  if (v === undefined) {
    return '—';
  }
  const s = JSON.stringify(v, (_key, value) =>
    isRedacted(value) ? '******' : value
  );
  return s.length > MAX_RAW_VALUE ? `${s.slice(0, MAX_RAW_VALUE)}…` : s;
}

function rawDelta(change: FieldChange): string {
  const delta = numericDelta(change);
  if (!delta) {
    return '';
  }
  const sign = delta.abs > 0 ? '+' : '';
  const abs = `${sign}${Number(delta.abs.toFixed(4))}`;
  return delta.pct === null
    ? abs
    : `${abs} (${sign}${Number(delta.pct.toFixed(1))}%)`;
}

function RawChanges({ changes }: { changes: FieldChange[] }) {
  return (
    <div className="overflow-hidden rounded-surface border border-border">
      <ValuesTable
        rows={changes.map((c, i) => ({
          key: `${c.field}:${c.path}:${i}`,
          label: (
            <span className="font-mono text-[13px] text-text-secondary">
              <span className="text-text-muted">
                {c.field}
                {c.path && !c.path.startsWith('[') ? '.' : ''}
              </span>
              {c.path}
            </span>
          ),
          a: rawValue(c.a),
          b: rawValue(c.b),
          delta: rawDelta(c)
        }))}
      />
    </div>
  );
}

// --- Values table ------------------------------------------------------------

type ValueRow = {
  key: string;
  label: React.ReactNode;
  a: string;
  b: string;
  delta: string;
};

// Two runs side by side, not a before and an after.
function ValuesTable({ rows }: { rows: ValueRow[] }) {
  const w = useTraceWord();
  const hasDelta = rows.some((r) => r.delta !== '');
  const th = 'px-4 py-2.5 text-left label-mono text-text-muted';
  const td = 'border-t border-border px-4 py-2.5 align-top';
  const value = 'break-all font-mono text-[13px] text-text-primary';
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead>
          <tr>
            <th className={th}>Field</th>
            {(['A', 'B'] as const).map((side) => (
              <th key={side} className={`${th} w-2/5 ${runColumn[side]}`}>
                <span className="flex items-center gap-2">
                  <SideTag side={side} />
                  {w.One} {side}
                </span>
              </th>
            ))}
            {hasDelta && <th className={`${th} text-right`}>Change</th>}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.key}>
              <td className={`${td} whitespace-nowrap text-text-muted`}>
                {r.label}
              </td>
              <td className={`${td} ${runColumn.A} ${value}`}>{r.a}</td>
              <td className={`${td} ${runColumn.B} ${value}`}>{r.b}</td>
              {hasDelta && (
                <td
                  className={`${td} whitespace-nowrap text-right font-mono text-[13px] text-text-secondary`}
                >
                  {r.delta}
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// --- Header --------------------------------------------------------------------

function RunSummary({
  side,
  trace,
  showName,
  onOpen,
  align
}: {
  side: 'A' | 'B';
  trace: TraceDetail;
  showName: boolean;
  onOpen: () => void;
  align: 'left' | 'right';
}) {
  const date = parseISO(trace.dateCreated);
  const w = useTraceWord();
  return (
    <button
      onClick={onOpen}
      title={`Open this ${w.one}`}
      className={`group flex min-w-0 flex-1 items-center gap-3 rounded-control px-3 py-2.5 text-left transition-colors hover:bg-bg-elevated ${
        align === 'right' ? 'sm:flex-row-reverse sm:text-right' : ''
      }`}
    >
      <SideTag side={side} />
      <span className="min-w-0 flex-1">
        {showName && (
          <span className="block truncate text-sm font-medium text-text-primary">
            {trace.name}
          </span>
        )}
        <span
          className={`flex items-center gap-1.5 text-sm ${showName ? 'text-text-muted' : 'font-medium text-text-primary'} ${
            align === 'right' ? 'sm:justify-end' : ''
          }`}
        >
          {format(date, 'd MMM, HH:mm:ss')}
          <ArrowUpRight
            size={12}
            className="shrink-0 text-text-muted opacity-0 transition-opacity group-hover:opacity-100"
          />
        </span>
        <span className="block text-xs text-text-muted">
          {formatDistanceToNowStrict(date, { addSuffix: true })}
          {trace.durationMs ? ` · ${formatDuration(trace.durationMs)}` : ''}
        </span>
      </span>
    </button>
  );
}

function UnavailableRun({ side }: { side: 'A' | 'B' }) {
  const w = useTraceWord();
  return (
    <div className="flex min-w-0 flex-1 items-center gap-3 px-3 py-2.5 text-sm text-text-muted">
      <SideTag side={side} />
      No longer available - this {w.one} may have expired.
    </div>
  );
}

// --- Outcome -------------------------------------------------------------------

function FactChips({
  facts,
  changedKeys,
  tone
}: {
  facts: Fact[];
  changedKeys?: Set<string>;
  tone?: 'removed' | 'added';
}) {
  if (facts.length === 0) {
    return null;
  }
  return (
    <div className="flex flex-wrap gap-1.5">
      {facts.map((f) => {
        const changed = changedKeys?.has(f.key);
        return (
          <span
            key={f.key}
            className={`inline-flex items-baseline gap-1.5 rounded-control border px-2.5 py-1 text-xs ${
              changed
                ? tone === 'removed'
                  ? 'border-danger/30 bg-danger/10'
                  : 'border-success/30 bg-success/10'
                : 'border-border bg-bg-elevated'
            }`}
          >
            <span className="text-text-muted">{f.key}</span>
            <span
              className={`font-mono font-medium ${
                changed
                  ? tone === 'removed'
                    ? 'text-danger'
                    : 'text-success'
                  : 'text-text-primary'
              }`}
            >
              {f.value}
            </span>
          </span>
        );
      })}
    </div>
  );
}

function OutcomeLane({
  side,
  span,
  facts,
  changedKeys,
  text
}: {
  side: 'A' | 'B';
  span: Span | null;
  facts: Fact[];
  changedKeys?: Set<string>;
  text: React.ReactNode;
}) {
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <div className="flex items-center gap-2">
        <SideTag side={side} />
        <span className="truncate text-xs text-text-muted">
          {span ? span.name : 'No visible steps'}
        </span>
      </div>
      {text && (
        <p className="text-lg font-medium leading-snug text-text-primary">
          {text}
        </p>
      )}
      <FactChips
        facts={facts}
        changedKeys={changedKeys}
        tone={side === 'A' ? 'removed' : 'added'}
      />
    </div>
  );
}

function SharedOutcome({ name, result }: { name: string; result: StepResult }) {
  const w = useTraceWord();
  return (
    <div className="flex flex-col gap-2.5">
      <span className="text-xs text-text-muted">
        Both {w.many} · {name}
      </span>
      {result.text && (
        <p className="text-lg font-medium leading-snug text-text-primary">
          {result.text}
        </p>
      )}
      <FactChips facts={result.facts} />
    </div>
  );
}

function OutcomeHero({
  diff,
  onJump
}: {
  diff: TraceDiff;
  onJump: (p: SpanPair) => void;
}) {
  const outcome = findOutcome(diff);
  const { counts, firstDivergence } = diff;
  const w = useTraceWord();

  let status: { label: string; variant: BadgeVariant };
  let body: React.ReactNode;

  if (!outcome) {
    status = {
      label: 'No visible steps',
      variant: 'neutral'
    };
    body = (
      <p className="text-sm text-text-muted">
        Neither {w.one} has any steps you can see.
      </p>
    );
  } else if (outcome.kind === 'sameStep' && outcome.pair.kind === 'same') {
    const result = stepResult(outcome.pair.a);
    status = firstDivergence
      ? {
          label: 'Same outcome, different path',
          variant: 'info'
        }
      : diff.traceMetadataChanges.length > 0
        ? // Same steps throughout, but the run details below differ.
          { label: 'Same outcome', variant: 'success' }
        : { label: `Identical ${w.many}`, variant: 'success' };
    body = <SharedOutcome name={outcome.pair.a.name} result={result} />;
  } else {
    const aSpan = outcome.kind === 'sameStep' ? outcome.pair.a : outcome.a;
    const bSpan =
      outcome.kind === 'sameStep' ? (outcome.pair as MatchedPair).b : outcome.b;
    const ra = aSpan ? stepResult(aSpan) : { text: null, facts: [] };
    const rb = bSpan ? stepResult(bSpan) : { text: null, facts: [] };

    const bByKey = new Map(rb.facts.map((f) => [f.key, f.value]));
    const aByKey = new Map(ra.facts.map((f) => [f.key, f.value]));
    const changedKeys = new Set(
      [...ra.facts, ...rb.facts]
        .filter((f) => aByKey.get(f.key) !== bByKey.get(f.key))
        .map((f) => f.key)
    );

    let aText: React.ReactNode = ra.text;
    let bText: React.ReactNode = rb.text;
    if (ra.text !== null && rb.text !== null && ra.text !== rb.text) {
      const parts = diffWords(ra.text, rb.text);
      aText = <WordDiff parts={parts.filter((p) => p.op !== 'added')} />;
      bText = <WordDiff parts={parts.filter((p) => p.op !== 'removed')} />;
    }
    const resultChanged = ra.text !== rb.text || changedKeys.size > 0;

    if (outcome.kind === 'sameStep' && !resultChanged) {
      // The last step differs only in its input; its output, and so the outcome, matches.
      status = {
        label: 'Same outcome, different path',
        variant: 'info'
      };
      body = <SharedOutcome name={aSpan!.name} result={ra} />;
    } else {
      status =
        outcome.kind === 'sameStep'
          ? {
              label: 'Outcome changed',
              variant: 'warning'
            }
          : {
              label: 'Ended on different steps',
              variant: 'warning'
            };
      body = (
        <div className="grid gap-5 sm:grid-cols-2 sm:gap-8">
          <OutcomeLane
            side="A"
            span={aSpan}
            facts={ra.facts}
            changedKeys={changedKeys}
            text={aText}
          />
          <OutcomeLane
            side="B"
            span={bSpan}
            facts={rb.facts}
            changedKeys={changedKeys}
            text={bText}
          />
        </div>
      );
    }
  }

  const legend = [
    { n: counts.same, label: 'identical', dot: 'bg-text-muted/40' },
    { n: counts.changed, label: 'changed', dot: 'bg-warning' },
    { n: counts.onlyA, label: 'only in A', dot: 'bg-danger' },
    { n: counts.onlyB, label: 'only in B', dot: 'bg-success' }
  ].filter((l) => l.n > 0);

  return (
    <section className="flex flex-col gap-3">
      <SectionHeader title="Outcome" />
      <div className="card overflow-hidden">
        <div className="flex flex-col gap-4 p-5">
          <Badge
            label={status.label}
            variant={status.variant}
            className="self-start"
          />
          {body}
        </div>
        <div className="border-t border-border px-5 py-3">
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5">
            <span className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-text-secondary">
              {legend.map((l) => (
                <span key={l.label} className="flex items-center gap-1.5">
                  <span className={`h-1.5 w-1.5 rounded-full ${l.dot}`} />
                  {l.n.toLocaleString()} {l.label}
                </span>
              ))}
            </span>
            {firstDivergence && (
              <button
                onClick={() => onJump(firstDivergence)}
                className="flex items-center gap-1.5 text-xs text-text-secondary transition-colors hover:text-text-primary"
              >
                First difference at
                <span className="font-medium text-text-primary">
                  {pairName(firstDivergence)}
                </span>
                <ArrowDown size={12} />
              </button>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}

// --- Timeline --------------------------------------------------------------------
//
// Shared steps are drawn once on the trunk; differing steps split into A and
// B lanes, then rejoin.

// Tints differing table cells via the table's own highlight fields.
function withTableHighlights(pair: SpanPair): [Span | null, Span | null] {
  if (pair.kind === 'onlyA') {
    return [pair.a, null];
  }
  if (pair.kind === 'onlyB') {
    return [null, pair.b];
  }
  if (pair.kind === 'same') {
    return [pair.a, pair.b];
  }
  let a = pair.a;
  let b = pair.b;
  for (const field of ['input', 'output'] as const) {
    if (isTableLike(a[field]) && isTableLike(b[field])) {
      const [ha, hb] = highlightTableChanges(a[field], b[field]);
      a = { ...a, [field]: ha } as Span;
      b = { ...b, [field]: hb } as Span;
    }
  }
  return [a, b];
}

function StepView({ span }: { span: Span }) {
  if (span.type === 'message') {
    return <MessageSpan span={span as Span & { type: 'message' }} isLast />;
  }
  return <SpanStep span={span} isLast />;
}

const kindBadges: Record<
  Exclude<SpanPair['kind'], 'same'>,
  { label: string; variant: BadgeVariant }
> = {
  changed: { label: 'Changed', variant: 'warning' },
  onlyA: { label: 'Only in A', variant: 'danger' },
  onlyB: { label: 'Only in B', variant: 'success' }
};

function Lane({ side, span }: { side: 'A' | 'B'; span: Span | null }) {
  const w = useTraceWord();
  return (
    <div className="flex min-w-0 flex-col gap-3 p-4">
      <span className="flex items-center gap-2 text-xs text-text-muted">
        <SideTag side={side} />
        {w.One} {side}
      </span>
      {span ? (
        <>
          {span.description && (
            <p className="text-sm text-text-secondary">{span.description}</p>
          )}
          <SpanContent span={span} />
        </>
      ) : (
        <p className="text-sm italic text-text-muted">
          Not in {w.one} {side}
        </p>
      )}
    </div>
  );
}

function SplitRow({
  pair,
  highlighted
}: {
  pair: SpanPair;
  highlighted: boolean;
}) {
  const summary = useMemo(
    () => (pair.kind === 'changed' ? summariseChange(pair) : null),
    [pair]
  );
  const hasSummary = !!summary && summary.lines.length > 0;
  // A step only one run has has no summary, so it starts open.
  const [expanded, setExpanded] = useState(!hasSummary);
  const [showRaw, setShowRaw] = useState(false);
  const [a, b] = useMemo(() => withTableHighlights(pair), [pair]);
  const badge = pair.kind === 'same' ? null : kindBadges[pair.kind];
  const changes = pair.kind === 'changed' ? pair.changes : [];

  return (
    <div
      id={rowAnchor(pair)}
      className={`card relative scroll-mt-40 overflow-hidden transition-shadow duration-700 ${
        highlighted ? 'ring-2 ring-warning/40' : ''
      }`}
    >
      <button
        onClick={() => setExpanded((v) => !v)}
        aria-expanded={expanded}
        className="flex w-full items-center gap-2 px-4 py-3 text-left transition-colors hover:bg-bg-elevated/60"
      >
        <ChevronRight
          size={13}
          className={`shrink-0 text-text-muted transition-transform ${expanded ? 'rotate-90' : ''}`}
        />
        <span className="truncate text-sm font-medium text-text-primary">
          {pairName(pair)}
        </span>
        {badge && (
          <Badge
            label={badge.label}
            variant={badge.variant}
            className="shrink-0"
          />
        )}
      </button>
      {hasSummary && (
        <div className="border-t border-border px-4 py-3">
          <SummaryLines summary={summary} />
          {changes.length > 0 && (
            <button
              onClick={() => setShowRaw((v) => !v)}
              className="mt-3 text-xs text-text-muted transition-colors hover:text-text-primary"
            >
              {showRaw ? 'Hide raw differences' : 'Show raw differences'}
            </button>
          )}
          {showRaw && (
            <div className="mt-3">
              <RawChanges changes={changes} />
            </div>
          )}
        </div>
      )}
      {expanded && (
        <div className="grid grid-cols-1 divide-y divide-border border-t border-border sm:grid-cols-2 sm:divide-x sm:divide-y-0">
          <Lane side="A" span={a} />
          <Lane side="B" span={b} />
        </div>
      )}
    </div>
  );
}

// A group whose own fields match. Starts open only if something inside differs.
function GroupRow({
  pair,
  highlighted
}: {
  pair: MatchedPair;
  highlighted: string | null;
}) {
  const differs = !pair.identical;
  const [open, setOpen] = useState(differs);
  const summary = useMemo(
    () => (differs ? summariseChange(pair) : null),
    [pair, differs]
  );
  const note = summary?.lines.find((l) => l.kind === 'note');

  return (
    <div id={rowAnchor(pair)} className="scroll-mt-40">
      <button
        onClick={() => setOpen((v) => !v)}
        className="relative flex w-full items-center gap-2 rounded-control py-2 pl-[10px] pr-2 text-left transition-colors hover:bg-bg-elevated/60"
      >
        <span
          className={`relative z-10 flex h-3 w-3 items-center justify-center rounded-full border-2 bg-bg-base ${
            differs ? 'border-warning' : 'border-border-strong'
          }`}
        />
        <ChevronRight
          size={13}
          className={`ml-2 shrink-0 text-text-muted transition-transform ${open ? 'rotate-90' : ''}`}
        />
        <Layers size={13} className="shrink-0 text-text-muted" />
        <span className="text-sm font-medium text-text-primary">
          {pair.a.name}
        </span>
        {note?.kind === 'note' && <Badge label={note.text} variant="warning" />}
      </button>
      {open && (
        <div className="ml-6 pt-1">
          {/* Don't fold an identical group's steps again once it's opened. */}
          <Timeline
            pairs={pair.children}
            highlighted={highlighted}
            foldIdentical={differs}
          />
        </div>
      )}
    </div>
  );
}

function FoldedRun({ count, onOpen }: { count: number; onOpen: () => void }) {
  return (
    <button
      onClick={onOpen}
      className="group relative flex items-center gap-3 py-1.5 pl-[14.5px] text-left"
    >
      <span className="relative z-10 flex flex-col gap-[3px]">
        <span className="h-[3px] w-[3px] rounded-full bg-text-muted/60" />
        <span className="h-[3px] w-[3px] rounded-full bg-text-muted/60" />
        <span className="h-[3px] w-[3px] rounded-full bg-text-muted/60" />
      </span>
      <span className="ml-3 rounded-control border border-border bg-bg-surface px-2.5 py-1 text-xs text-text-muted transition-colors group-hover:bg-bg-elevated group-hover:text-text-secondary">
        {plural(count, 'identical step')}
      </span>
    </button>
  );
}

function Timeline({
  pairs,
  highlighted,
  foldIdentical = true
}: {
  pairs: SpanPair[];
  highlighted: string | null;
  foldIdentical?: boolean;
}) {
  const [openRuns, setOpenRuns] = useState<Set<number>>(new Set());

  // Fold consecutive identical steps, as a code diff hides unchanged context.
  const blocks = useMemo(() => {
    const out: ({ run: SpanPair[]; start: number } | SpanPair)[] = [];
    let run: SpanPair[] = [];
    let start = 0;
    const flush = () => {
      if (run.length > 1) {
        out.push({ run, start });
      } else {
        out.push(...run);
      }
      run = [];
    };
    pairs.forEach((p, i) => {
      if (foldIdentical && p.identical) {
        if (run.length === 0) {
          start = i;
        }
        run.push(p);
      } else {
        flush();
        out.push(p);
      }
    });
    flush();
    return out;
  }, [pairs, foldIdentical]);

  const renderPair = (p: SpanPair) => {
    if (p.kind === 'same' && p.children.length > 0) {
      return <GroupRow key={pairId(p)} pair={p} highlighted={highlighted} />;
    }
    if (p.identical) {
      return (
        <div key={pairId(p)} id={rowAnchor(p)} className="scroll-mt-40">
          <StepView span={(p as MatchedPair).a} />
        </div>
      );
    }
    return (
      <div key={pairId(p)} className="py-1.5">
        <SplitRow pair={p} highlighted={highlighted === pairId(p)} />
        {p.children.length > 0 && (
          <div className="ml-6 mt-2">
            <Timeline pairs={p.children} highlighted={highlighted} />
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="relative flex flex-col">
      {/* The trunk; split cards draw over it. */}
      <span className="pointer-events-none absolute bottom-3 left-4 top-3 w-px bg-border/70" />
      {blocks.map((block) =>
        'run' in block ? (
          openRuns.has(block.start) ? (
            block.run.map(renderPair)
          ) : (
            <FoldedRun
              key={`run:${block.start}`}
              count={block.run.length}
              onOpen={() => setOpenRuns((s) => new Set(s).add(block.start))}
            />
          )
        ) : (
          renderPair(block)
        )
      )}
    </div>
  );
}

// --- Run details -----------------------------------------------------------------

function RunDetails({ changes }: { changes: FieldChange[] }) {
  const w = useTraceWord();
  return (
    <section className="flex flex-col gap-3">
      <SectionHeader title={`${w.One} details`} />
      <div className="card overflow-hidden">
        <ValuesTable
          rows={changes.map((c, i) => ({
            key: `${c.path}:${i}`,
            label: c.path || 'metadata',
            a: humanValue(c.a),
            b: humanValue(c.b),
            delta: rawDelta(c)
          }))}
        />
      </div>
    </section>
  );
}

// --- Page ------------------------------------------------------------------------

export default function TraceComparePage() {
  const search = useSearch({ strict: false }) as TraceCompareSearch;
  const w = useTraceWord();
  const {
    navigate,
    tracesTarget,
    traceDetailTarget,
    traceGroupTarget,
    traceCompareTarget
  } = usePortalAwareNav();
  const memory = useTraceMemory();

  const aQuery = useCompareTrace(search.a);
  const bQuery = useCompareTrace(search.b);
  const timezone = useProject().data?.timezone ?? 'UTC';
  const a = aQuery.data ?? null;
  const b = bQuery.data ?? null;

  const diff = useMemo(() => (a && b ? diffTraces(a, b) : null), [a, b]);
  const [highlighted, setHighlighted] = useState<string | null>(null);
  const highlightTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(highlightTimer.current), []);

  const is404 = (err: unknown) => err instanceof ApiError && err.status === 404;

  // Only called with the first divergence, which is never folded, so its row exists.
  function jumpTo(p: SpanPair) {
    document
      .getElementById(rowAnchor(p))
      ?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    setHighlighted(pairId(p));
    clearTimeout(highlightTimer.current);
    highlightTimer.current = setTimeout(() => setHighlighted(null), 1500);
  }

  const tracesCrumb = {
    label: 'Traces',
    onClick: () =>
      navigate({ ...tracesTarget(false), search: memory.backToListSearch() })
  };

  if (!search.a || !search.b || search.a === search.b) {
    return (
      <>
        <PageHeader
          breadcrumbs={[tracesCrumb, { label: 'Compare' }]}
          title={`Compare ${w.many}`}
        />
        <PageBody>
          <EmptyState
            ghost="none"
            title={`Pick two ${w.many} to compare`}
            description={`Open a group and select two of its ${w.many}, or use “Compare with another ${w.one}” from any ${w.one}.`}
          />
        </PageBody>
      </>
    );
  }

  const otherError =
    (aQuery.isError && !is404(aQuery.error)) ||
    (bQuery.isError && !is404(bQuery.error));
  const sameName = !!a && !!b && a.name === b.name;
  const title = sameName ? a!.name : `Compare ${w.many}`;
  // Both runs share a group; link back over a period that includes both.
  const groupCrumb =
    sameName && a!.environment === b!.environment
      ? {
          label: a!.name,
          onClick: () =>
            navigate(
              traceGroupTarget(
                a!.name,
                a!.environment,
                memory.backToGroupSearch(
                  a!.name,
                  a!.environment,
                  [a!.dateCreated, b!.dateCreated],
                  timezone
                )
              )
            )
        }
      : null;

  const runSlot = (
    side: 'A' | 'B',
    trace: TraceDetail | null,
    query: typeof aQuery
  ) =>
    trace ? (
      <RunSummary
        side={side}
        trace={trace}
        showName={!sameName}
        align={side === 'A' ? 'left' : 'right'}
        onOpen={() => navigate(traceDetailTarget(trace.id, false))}
      />
    ) : is404(query.error) ? (
      <UnavailableRun side={side} />
    ) : (
      <Skeleton className="h-[60px] flex-1 rounded-control" />
    );

  return (
    <>
      <PageHeader
        breadcrumbs={[
          tracesCrumb,
          ...(groupCrumb ? [groupCrumb] : []),
          { label: 'Compare' }
        ]}
        title={title}
        subtitle={
          <span className="flex items-center gap-1.5">
            <GitCompareArrows size={13} />
            Comparing two {w.many}
          </span>
        }
      />
      <PageBody>
        <div className="card flex flex-col items-stretch gap-1 p-1.5 sm:flex-row sm:items-center">
          {runSlot('A', a, aQuery)}
          <button
            onClick={() =>
              navigate({
                ...traceCompareTarget(search.b!, search.a!),
                replace: true
              })
            }
            title="Swap A and B"
            aria-label="Swap A and B"
            className="mx-auto flex h-8 w-8 shrink-0 items-center justify-center rounded-control border border-border bg-bg-elevated text-text-muted transition-all hover:rotate-180 hover:bg-bg-overlay hover:text-text-primary"
          >
            <ArrowLeftRight size={13} />
          </button>
          {runSlot('B', b, bQuery)}
        </div>
        {otherError && (
          <ErrorMessage
            message={`Couldn't load these ${w.many}.`}
            variant="banner"
          />
        )}
        {a && b && !sameName && (
          <p className="flex items-center gap-2 text-xs text-warning">
            <TriangleAlert size={12} />
            These are different kinds of decision, so most steps may not line
            up.
          </p>
        )}
        {diff && (
          <>
            <OutcomeHero diff={diff} onJump={jumpTo} />

            {diff.traceMetadataChanges.length > 0 && (
              <RunDetails changes={diff.traceMetadataChanges} />
            )}

            {diff.root.length > 0 && (
              <section className="flex flex-col gap-3">
                <SectionHeader title="Steps" />
                <Timeline pairs={diff.root} highlighted={highlighted} />
              </section>
            )}
          </>
        )}
      </PageBody>
    </>
  );
}
