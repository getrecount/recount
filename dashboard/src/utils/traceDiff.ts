import type { Span, TraceDetail } from '@/types/trace';
import { isRedacted } from '@/utils/format';
import { buildSpanTree } from '@/utils/spans';

// durationMs is left out: it differs on nearly every run and would bury the
// real differences.
const COMPARED_FIELDS = [
  'description',
  'input',
  'output',
  'metadata',
  'alerts'
] as const;

export type ComparedField = (typeof COMPARED_FIELDS)[number];

export type FieldChange = {
  field: ComparedField;
  // e.g. 'lines[2].amount'; '' for the field itself.
  path: string;
  kind: 'added' | 'removed' | 'changed';
  a?: unknown;
  b?: unknown;
};

export type SpanPair =
  | {
      kind: 'same' | 'changed';
      a: Span;
      b: Span;
      changes: FieldChange[];
      // Hit MAX_CHANGES_PER_SPAN or MAX_DEPTH; `changes` is incomplete.
      truncated: boolean;
      children: SpanPair[];
      // This span and all descendants are 'same'.
      identical: boolean;
    }
  | { kind: 'onlyA'; a: Span; children: SpanPair[]; identical: false }
  | { kind: 'onlyB'; b: Span; children: SpanPair[]; identical: false };

export type TraceDiff = {
  root: SpanPair[];
  // First non-'same' span in pre-order; null when identical.
  firstDivergence: SpanPair | null;
  counts: Record<SpanPair['kind'], number>;
  traceMetadataChanges: FieldChange[];
};

// Payloads can be up to 512KB; cap the work.
const MAX_DEPTH = 12;
const MAX_CHANGES_PER_SPAN = 200;

// LCS is O(n*m) per sibling list; past this, fall back to occurrence matching.
const MAX_LCS_CELLS = 250_000;

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ISO_TIMESTAMP_RE =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?$/;

// UUIDs and timestamps always differ between runs, so treat them as equal.
function isVolatile(v: unknown): boolean {
  return typeof v === 'string' && (UUID_RE.test(v) || ISO_TIMESTAMP_RE.test(v));
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function joinPath(base: string, key: string | number): string {
  if (typeof key === 'number') {
    return `${base}[${key}]`;
  }
  return base ? `${base}.${key}` : key;
}

type Collector = {
  field: ComparedField;
  changes: FieldChange[];
  truncated: boolean;
  // The change cap was hit, so stop walking. A too-deep difference sets
  // `truncated` without stopping.
  full: boolean;
};

function push(c: Collector, change: Omit<FieldChange, 'field'>): void {
  if (c.changes.length >= MAX_CHANGES_PER_SPAN) {
    c.truncated = true;
    c.full = true;
    return;
  }
  c.changes.push({ field: c.field, ...change });
}

// Missing keys are passed as `undefined` so absent and null stay distinct.
function diffValues(
  a: unknown,
  b: unknown,
  path: string,
  depth: number,
  c: Collector
): void {
  if (a === undefined && b === undefined) {
    return;
  }
  if (a === undefined) {
    push(c, { path, kind: 'added', b });
    return;
  }
  if (b === undefined) {
    push(c, { path, kind: 'removed', a });
    return;
  }
  if (Object.is(a, b)) {
    return;
  }
  if (isVolatile(a) && isVolatile(b)) {
    return;
  }

  // Redacted values are indistinguishable to the viewer; don't walk them.
  if (isRedacted(a) || isRedacted(b)) {
    if (!(isRedacted(a) && isRedacted(b))) {
      push(c, { path, kind: 'changed', a, b });
    }
    return;
  }

  const bothArrays = Array.isArray(a) && Array.isArray(b);
  const bothObjects = isPlainObject(a) && isPlainObject(b);
  if (!bothArrays && !bothObjects) {
    push(c, { path, kind: 'changed', a, b });
    return;
  }

  if (depth >= MAX_DEPTH) {
    if (JSON.stringify(a) !== JSON.stringify(b)) {
      c.truncated = true;
      push(c, { path, kind: 'changed', a, b });
    }
    return;
  }

  if (bothArrays) {
    const aa = a as unknown[];
    const ba = b as unknown[];
    const len = Math.max(aa.length, ba.length);
    for (let i = 0; i < len && !c.full; i++) {
      diffValues(aa[i], ba[i], joinPath(path, i), depth + 1, c);
    }
    return;
  }

  const ao = a as Record<string, unknown>;
  const bo = b as Record<string, unknown>;
  const keys = new Set([...Object.keys(ao), ...Object.keys(bo)]);
  for (const key of keys) {
    if (c.full) {
      return;
    }
    diffValues(
      Object.hasOwn(ao, key) ? ao[key] : undefined,
      Object.hasOwn(bo, key) ? bo[key] : undefined,
      joinPath(path, key),
      depth + 1,
      c
    );
  }
}

export function diffJson(
  field: ComparedField,
  a: unknown,
  b: unknown
): { changes: FieldChange[]; truncated: boolean } {
  const c: Collector = { field, changes: [], truncated: false, full: false };
  // null and undefined both mean "no value" at the top level of a span field.
  diffValues(a ?? undefined, b ?? undefined, '', 0, c);
  return { changes: c.changes, truncated: c.truncated };
}

export function numericDelta(
  change: FieldChange
): { abs: number; pct: number | null } | null {
  if (
    change.kind !== 'changed' ||
    typeof change.a !== 'number' ||
    typeof change.b !== 'number'
  ) {
    return null;
  }
  const abs = change.b - change.a;
  return { abs, pct: change.a === 0 ? null : (abs / Math.abs(change.a)) * 100 };
}

// Not by `order`, which shifts when one trace takes an extra branch.
function spanKey(s: Span): string {
  return `${s.type}\u0000${s.name}`;
}

type Match = { ai: number; bi: number };

function lcsMatches(a: Span[], b: Span[]): Match[] {
  const ak = a.map(spanKey);
  const bk = b.map(spanKey);
  const n = ak.length;
  const m = bk.length;
  // dp[i][j] = LCS length of ak[i..] and bk[j..], flattened.
  const w = m + 1;
  const dp = new Uint32Array((n + 1) * w);
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      dp[i * w + j] =
        ak[i] === bk[j]
          ? dp[(i + 1) * w + j + 1] + 1
          : Math.max(dp[(i + 1) * w + j], dp[i * w + j + 1]);
    }
  }
  const matches: Match[] = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (ak[i] === bk[j]) {
      matches.push({ ai: i, bi: j });
      i++;
      j++;
    } else if (dp[(i + 1) * w + j] >= dp[i * w + j + 1]) {
      i++;
    } else {
      j++;
    }
  }
  return matches;
}

// Pairs the k-th occurrence of each key in A and B, keeping only pairs that
// stay in order so the alignment is valid.
function occurrenceMatches(a: Span[], b: Span[]): Match[] {
  const positionsInB = new Map<string, number[]>();
  b.forEach((s, bi) => {
    const k = spanKey(s);
    const list = positionsInB.get(k);
    if (list) {
      list.push(bi);
    } else {
      positionsInB.set(k, [bi]);
    }
  });
  const seen = new Map<string, number>();
  const matches: Match[] = [];
  let lastBi = -1;
  a.forEach((s, ai) => {
    const k = spanKey(s);
    const nth = seen.get(k) ?? 0;
    seen.set(k, nth + 1);
    const bi = positionsInB.get(k)?.[nth];
    if (bi !== undefined && bi > lastBi) {
      matches.push({ ai, bi });
      lastBi = bi;
    }
  });
  return matches;
}

type Tree = ReturnType<typeof buildSpanTree>;

function onlySide(side: 'onlyA' | 'onlyB', span: Span, tree: Tree): SpanPair {
  const children = (tree.childrenMap.get(span.order) ?? []).map((child) =>
    onlySide(side, child, tree)
  );
  return side === 'onlyA'
    ? { kind: 'onlyA', a: span, children, identical: false }
    : { kind: 'onlyB', b: span, children, identical: false };
}

function pairSpans(a: Span, b: Span, treeA: Tree, treeB: Tree): SpanPair {
  const changes: FieldChange[] = [];
  let truncated = false;
  for (const field of COMPARED_FIELDS) {
    const result = diffJson(field, a[field], b[field]);
    changes.push(...result.changes);
    truncated ||= result.truncated;
  }
  const children = alignSiblings(
    treeA.childrenMap.get(a.order) ?? [],
    treeB.childrenMap.get(b.order) ?? [],
    treeA,
    treeB
  );
  const kind = changes.length > 0 ? 'changed' : 'same';
  return {
    kind,
    a,
    b,
    changes,
    truncated,
    children,
    identical: kind === 'same' && children.every((ch) => ch.identical)
  };
}

function alignSiblings(
  a: Span[],
  b: Span[],
  treeA: Tree,
  treeB: Tree
): SpanPair[] {
  const matches =
    a.length * b.length > MAX_LCS_CELLS
      ? occurrenceMatches(a, b)
      : lcsMatches(a, b);

  const out: SpanPair[] = [];
  let ai = 0;
  let bi = 0;
  // Sentinel past both ends flushes the trailing unmatched spans.
  for (const m of [...matches, { ai: a.length, bi: b.length }]) {
    // A's leftovers before B's, like a unified diff's -/+ lines.
    for (; ai < m.ai; ai++) {
      out.push(onlySide('onlyA', a[ai], treeA));
    }
    for (; bi < m.bi; bi++) {
      out.push(onlySide('onlyB', b[bi], treeB));
    }
    if (m.ai < a.length && m.bi < b.length) {
      out.push(pairSpans(a[m.ai], b[m.bi], treeA, treeB));
      ai = m.ai + 1;
      bi = m.bi + 1;
    }
  }
  return out;
}

function walk(pairs: SpanPair[], visit: (p: SpanPair) => void): void {
  for (const p of pairs) {
    visit(p);
    walk(p.children, visit);
  }
}

export function diffTraces(
  a: Pick<TraceDetail, 'spans' | 'metadata'>,
  b: Pick<TraceDetail, 'spans' | 'metadata'>
): TraceDiff {
  const treeA = buildSpanTree(a.spans);
  const treeB = buildSpanTree(b.spans);
  const root = alignSiblings(treeA.topLevel, treeB.topLevel, treeA, treeB);

  const counts = { same: 0, changed: 0, onlyA: 0, onlyB: 0 };
  let firstDivergence: SpanPair | null = null;
  walk(root, (p) => {
    counts[p.kind]++;
    if (!firstDivergence && p.kind !== 'same') {
      firstDivergence = p;
    }
  });

  return {
    root,
    firstDivergence,
    counts,
    traceMetadataChanges: diffJson('metadata', a.metadata, b.metadata).changes
  };
}
