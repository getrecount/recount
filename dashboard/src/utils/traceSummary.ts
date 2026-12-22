import { isCalculationSide } from 'calc';

import type { Span, SpanAlert } from '@/types/trace';
import { calculationTables } from '@/utils/calculations';
import { isRedacted } from '@/utils/format';
import {
  diffJson,
  numericDelta,
  type FieldChange,
  type SpanPair,
  type TraceDiff
} from '@/utils/traceDiff';

// Describes a span pair's differences in human terms ("Low margin: passed →
// warn"), per span type. traceDiff.ts decides which steps differ.

export type WordPart = { text: string; op: 'same' | 'removed' | 'added' };

export type Tone = 'ok' | 'warn' | 'error';

export type SummaryLine =
  | {
      kind: 'value';
      label: string;
      a: string;
      b: string;
      delta?: string;
      aTone?: Tone;
      bTone?: Tone;
    }
  | { kind: 'text'; label?: string; parts: WordPart[] }
  | { kind: 'note'; text: string };

export type ChangeSummary = {
  lines: SummaryLine[];
  // Lines cut to keep the summary short.
  hidden: number;
};

const MAX_LINES = 4;
const MAX_VALUE_LENGTH = 80;
// LCS table size cap for the word diff; past it, show a straight replacement.
const MAX_WORD_CELLS = 40_000;

// --- Values --------------------------------------------------------------

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

export function humanValue(v: unknown): string {
  if (v === undefined) {
    return '—';
  }
  if (v === null) {
    return 'none';
  }
  if (isRedacted(v)) {
    return '******';
  }
  if (typeof v === 'string') {
    if (v === '') {
      return '(empty)';
    }
    return v.length > MAX_VALUE_LENGTH ? `${v.slice(0, MAX_VALUE_LENGTH)}…` : v;
  }
  if (typeof v === 'number') {
    return v.toLocaleString();
  }
  if (typeof v === 'boolean') {
    return v ? 'true' : 'false';
  }
  const s = JSON.stringify(v, (_k, value) =>
    isRedacted(value) ? '******' : value
  );
  return s.length > MAX_VALUE_LENGTH ? `${s.slice(0, MAX_VALUE_LENGTH)}…` : s;
}

function formatDelta(a: unknown, b: unknown): string | undefined {
  const delta = numericDelta({
    field: 'output',
    path: '',
    kind: 'changed',
    a,
    b
  });
  if (!delta) {
    return undefined;
  }
  const sign = delta.abs > 0 ? '+' : '';
  if (delta.pct === null) {
    return `${sign}${Number(delta.abs.toFixed(4))}`;
  }
  return `${sign}${Number(delta.pct.toFixed(1))}%`;
}

function valueLine(
  label: string,
  a: unknown,
  b: unknown
): Extract<SummaryLine, { kind: 'value' }> {
  return {
    kind: 'value',
    label,
    a: humanValue(a),
    b: humanValue(b),
    delta: formatDelta(a, b)
  };
}

function get(obj: unknown, key: string): unknown {
  return isPlainObject(obj) ? obj[key] : undefined;
}

// --- Word diff -----------------------------------------------------------

function mergeParts(parts: WordPart[]): WordPart[] {
  const out: WordPart[] = [];
  for (const p of parts) {
    const last = out[out.length - 1];
    if (last && last.op === p.op) {
      last.text += p.text;
    } else {
      out.push({ ...p });
    }
  }
  return out;
}

export function diffWords(a: string, b: string): WordPart[] {
  if (a === b) {
    return a ? [{ text: a, op: 'same' }] : [];
  }
  const at = a.split(/(\s+)/).filter(Boolean);
  const bt = b.split(/(\s+)/).filter(Boolean);
  const n = at.length;
  const m = bt.length;

  if (n * m > MAX_WORD_CELLS) {
    return [
      ...(a ? [{ text: a, op: 'removed' as const }] : []),
      ...(b ? [{ text: b, op: 'added' as const }] : [])
    ];
  }

  const w = m + 1;
  const dp = new Uint32Array((n + 1) * w);
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      dp[i * w + j] =
        at[i] === bt[j]
          ? dp[(i + 1) * w + j + 1] + 1
          : Math.max(dp[(i + 1) * w + j], dp[i * w + j + 1]);
    }
  }

  const parts: WordPart[] = [];
  let i = 0;
  let j = 0;
  while (i < n || j < m) {
    if (i < n && j < m && at[i] === bt[j]) {
      parts.push({ text: at[i], op: 'same' });
      i++;
      j++;
    } else if (j >= m || (i < n && dp[(i + 1) * w + j] >= dp[i * w + j + 1])) {
      parts.push({ text: at[i], op: 'removed' });
      i++;
    } else {
      parts.push({ text: bt[j], op: 'added' });
      j++;
    }
  }
  return mergeParts(parts);
}

// --- Per-type summaries --------------------------------------------------

function alertLabel(alert: SpanAlert, i: number): string {
  return alert.label ?? `Alert ${i + 1}`;
}

function statusWord(status: Tone): string {
  return status === 'ok' ? 'passed' : status;
}

// Alerts lead, on every span type.
function alertLines(a: Span, b: Span): SummaryLine[] {
  const aAlerts = a.alerts ?? [];
  const bAlerts = b.alerts ?? [];
  const bByLabel = new Map(bAlerts.map((al, i) => [alertLabel(al, i), al]));
  const lines: SummaryLine[] = [];
  const seen = new Set<string>();

  aAlerts.forEach((al, i) => {
    const label = alertLabel(al, i);
    seen.add(label);
    const other = bByLabel.get(label);
    if (!other) {
      lines.push({ kind: 'note', text: `Alert “${label}” not checked in B` });
    } else if (other.status !== al.status) {
      lines.push({
        kind: 'value',
        label,
        a: statusWord(al.status),
        b: statusWord(other.status),
        aTone: al.status,
        bTone: other.status
      });
    } else {
      // Same verdict, but the measured values may have moved.
      lines.push(...alertCheckLines(label, al, other));
    }
  });
  bAlerts.forEach((al, i) => {
    const label = alertLabel(al, i);
    if (!seen.has(label)) {
      lines.push({ kind: 'note', text: `Alert “${label}” only checked in B` });
    }
  });
  return lines;
}

function alertCheckLines(
  label: string,
  a: SpanAlert,
  b: SpanAlert
): SummaryLine[] {
  const aChecks = a.checks ?? [];
  const bChecks = b.checks ?? [];
  const lines: SummaryLine[] = [];
  for (let i = 0; i < Math.max(aChecks.length, bChecks.length); i++) {
    const av = aChecks[i]?.value;
    const bv = bChecks[i]?.value;
    if (av === bv) {
      continue;
    }
    const target = aChecks[i]?.target ?? bChecks[i]?.target;
    lines.push(valueLine(target ? `${label} · ${target}` : label, av, bv));
  }
  return lines;
}

function messageLines(a: Span, b: Span): SummaryLine[] {
  const lines: SummaryLine[] = [];
  const aText = get(a.output, 'text');
  const bText = get(b.output, 'text');
  if (aText !== bText) {
    lines.push({
      kind: 'text',
      parts: diffWords(
        typeof aText === 'string' ? aText : '',
        typeof bText === 'string' ? bText : ''
      )
    });
  }
  const aLevel = get(a.output, 'level') ?? 'info';
  const bLevel = get(b.output, 'level') ?? 'info';
  if (aLevel !== bLevel) {
    lines.push({
      kind: 'value',
      label: 'Level',
      a: String(aLevel),
      b: String(bLevel),
      aTone: aLevel === 'info' ? 'ok' : (aLevel as Tone),
      bTone: bLevel === 'info' ? 'ok' : (bLevel as Tone)
    });
  }
  return lines;
}

function httpLines(a: Span, b: Span): SummaryLine[] {
  const lines: SummaryLine[] = [];
  const aStatus = get(a.output, 'status');
  const bStatus = get(b.output, 'status');
  if (aStatus !== bStatus) {
    const tone = (s: unknown): Tone | undefined =>
      typeof s !== 'number'
        ? undefined
        : s >= 500
          ? 'error'
          : s >= 400
            ? 'warn'
            : 'ok';
    lines.push({
      kind: 'value',
      label: 'Status',
      a: humanValue(aStatus),
      b: humanValue(bStatus),
      aTone: tone(aStatus),
      bTone: tone(bStatus)
    });
  }
  for (const key of ['method', 'url']) {
    const av = get(a.input, key);
    const bv = get(b.input, key);
    if (av !== bv) {
      lines.push(valueLine(key === 'url' ? 'URL' : 'Method', av, bv));
    }
  }
  if (
    diffJson('input', get(a.input, 'body'), get(b.input, 'body')).changes.length
  ) {
    lines.push({ kind: 'note', text: 'Request body differs' });
  }
  if (
    diffJson('output', get(a.output, 'body'), get(b.output, 'body')).changes
      .length
  ) {
    lines.push({ kind: 'note', text: 'Response body differs' });
  }
  return lines;
}

function llmText(output: unknown): string | null {
  if (typeof output === 'string') {
    return output;
  }
  for (const key of ['response', 'text', 'content']) {
    const v = get(output, key);
    if (typeof v === 'string') {
      return v;
    }
  }
  return null;
}

function llmLines(a: Span, b: Span): SummaryLine[] {
  const lines: SummaryLine[] = [];
  for (const key of ['provider', 'model']) {
    const av = get(a.input, key);
    const bv = get(b.input, key);
    if (av !== bv) {
      lines.push(valueLine(key === 'model' ? 'Model' : 'Provider', av, bv));
    }
  }
  const aText = llmText(a.output);
  const bText = llmText(b.output);
  if (aText !== bText) {
    lines.push({
      kind: 'text',
      label: 'Response',
      parts: diffWords(aText ?? '', bText ?? '')
    });
  }
  const promptChanged =
    diffJson('input', get(a.input, 'messages'), get(b.input, 'messages'))
      .changes.length > 0 ||
    diffJson('input', get(a.input, 'prompt'), get(b.input, 'prompt')).changes
      .length > 0;
  if (promptChanged) {
    lines.push({ kind: 'note', text: 'Prompt differs' });
  }
  return lines;
}

function rowCount(output: unknown): number | null {
  if (Array.isArray(output)) {
    return output.length;
  }
  const count = get(output, 'count');
  if (typeof count === 'number') {
    return count;
  }
  const rows = get(output, 'rows');
  if (Array.isArray(rows)) {
    return rows.length;
  }
  return null;
}

function dbLines(a: Span, b: Span): SummaryLine[] {
  const lines: SummaryLine[] = [];
  const aRows = rowCount(a.output);
  const bRows = rowCount(b.output);
  if (aRows !== bRows) {
    lines.push(valueLine('Rows returned', aRows, bRows));
  }
  if (get(a.input, 'query') !== get(b.input, 'query')) {
    lines.push({ kind: 'note', text: 'Query differs' });
  } else if (
    diffJson('input', get(a.input, 'params'), get(b.input, 'params')).changes
      .length > 0
  ) {
    lines.push({ kind: 'note', text: 'Query parameters differ' });
  }
  return lines;
}

// --- Tables --------------------------------------------------------------

type TableHighlight = 'danger' | 'warn' | 'success' | 'info' | 'muted';

type TableLike = {
  columns: (string | { label: string })[];
  rows?: unknown[][];
  sections?: { rows: unknown[][] }[];
  rowHighlights?: (TableHighlight | null)[];
  cellHighlights?: (TableHighlight | null)[][];
  [key: string]: unknown;
};

export function isTableLike(v: unknown): v is TableLike {
  return (
    isPlainObject(v) &&
    Array.isArray(v.columns) &&
    (Array.isArray(v.rows) || Array.isArray(v.sections))
  );
}

function tableRows(t: TableLike): unknown[][] {
  return t.rows ?? t.sections?.flatMap((s) => s.rows) ?? [];
}

function columnLabel(c: string | { label: string }): string {
  return typeof c === 'string' ? c : c.label;
}

function cellValue(cell: unknown): unknown {
  return isPlainObject(cell) &&
    (cell.__cellSpan === true || cell.__cell === true)
    ? cell.value
    : cell;
}

// Calculations compare as the table rows they render.
function asTableLike(v: unknown): TableLike | null {
  if (isTableLike(v)) {
    return v;
  }
  if (!isCalculationSide(v)) {
    return null;
  }
  const tables = calculationTables(v, { portal: false });
  if (tables.length === 0) {
    return null;
  }
  return {
    columns: tables.reduce(
      (widest, t) => (t.columns.length > widest.length ? t.columns : widest),
      tables[0].columns
    ),
    sections: tables.flatMap((t) => t.sections)
  };
}

function sameCell(a: unknown, b: unknown): boolean {
  return diffJson('output', cellValue(a), cellValue(b)).changes.length === 0;
}

type RowMatch = {
  matched: [number, number][];
  onlyA: number[];
  onlyB: number[];
  keyed: boolean;
};

// Match rows by first cell when it's unique on both sides, so an inserted row
// doesn't shift every row after it. Otherwise match by position.
function matchRows(a: unknown[][], b: unknown[][]): RowMatch {
  const key = (row: unknown[]) => humanValue(cellValue(row[0]));
  const aKeys = a.map(key);
  const bKeys = b.map(key);
  const unique = (keys: string[]) => new Set(keys).size === keys.length;

  if (a.length > 0 && b.length > 0 && unique(aKeys) && unique(bKeys)) {
    const bIndex = new Map(bKeys.map((k, i) => [k, i]));
    const matched: [number, number][] = [];
    const onlyA: number[] = [];
    aKeys.forEach((k, i) => {
      const j = bIndex.get(k);
      if (j === undefined) {
        onlyA.push(i);
      } else {
        matched.push([i, j]);
      }
    });
    const matchedB = new Set(matched.map(([, j]) => j));
    const onlyB = bKeys.flatMap((_, j) => (matchedB.has(j) ? [] : [j]));
    // If most rows don't line up, the first column isn't really a key.
    if (matched.length >= Math.min(a.length, b.length) / 2) {
      return { matched, onlyA, onlyB, keyed: true };
    }
  }

  const n = Math.min(a.length, b.length);
  return {
    matched: Array.from({ length: n }, (_, i) => [i, i] as [number, number]),
    onlyA: Array.from({ length: a.length - n }, (_, i) => n + i),
    onlyB: Array.from({ length: b.length - n }, (_, i) => n + i),
    keyed: false
  };
}

function plural(n: number, word: string): string {
  return `${n} ${word}${n === 1 ? '' : 's'}`;
}

function tableLines(a: TableLike, b: TableLike): SummaryLine[] {
  const aRows = tableRows(a);
  const bRows = tableRows(b);
  const labels = (b.columns.length >= a.columns.length ? b : a).columns.map(
    columnLabel
  );
  const { matched, onlyA, onlyB, keyed } = matchRows(aRows, bRows);
  // A two-column keyed table is a key/value list: "Premium: 1,240 → 1,390".
  const keyValue = keyed && labels.length === 2;

  const lines: SummaryLine[] = [];
  let changedRows = 0;
  for (const [i, j] of matched) {
    const ra = aRows[i];
    const rb = bRows[j];
    const width = Math.max(ra.length, rb.length);
    let rowChanged = false;
    for (let c = keyed ? 1 : 0; c < width; c++) {
      if (sameCell(ra[c], rb[c])) {
        continue;
      }
      rowChanged = true;
      const rowName = keyed ? humanValue(cellValue(ra[0])) : `Row ${i + 1}`;
      const label = keyValue
        ? rowName
        : `${rowName} · ${labels[c] ?? `Column ${c + 1}`}`;
      lines.push(valueLine(label, cellValue(ra[c]), cellValue(rb[c])));
    }
    if (rowChanged) {
      changedRows++;
    }
  }

  const counts = [
    onlyB.length && `${plural(onlyB.length, 'row')} added`,
    onlyA.length && `${plural(onlyA.length, 'row')} removed`
  ].filter(Boolean);
  if (counts.length) {
    lines.unshift({ kind: 'note', text: counts.join(', ') });
  }
  if (!keyValue && changedRows > 2) {
    // Past a couple of rows, individual cells stop being a summary.
    return [
      ...lines.filter((l) => l.kind === 'note'),
      { kind: 'note', text: `${plural(changedRows, 'row')} changed` }
    ];
  }
  return lines;
}

// Marks differences via the tables' own highlight fields. Sectioned tables are
// returned untouched.
export function highlightTableChanges(
  a: unknown,
  b: unknown
): [unknown, unknown] {
  if (!isTableLike(a) || !isTableLike(b) || !a.rows || !b.rows) {
    return [a, b];
  }
  const { matched, onlyA, onlyB, keyed } = matchRows(a.rows, b.rows);

  const aCells = a.rows.map((row, i) =>
    row.map((_, c) => a.cellHighlights?.[i]?.[c] ?? null)
  );
  const bCells = b.rows.map((row, i) =>
    row.map((_, c) => b.cellHighlights?.[i]?.[c] ?? null)
  );
  const aRowHl = a.rows.map((_, i) => a.rowHighlights?.[i] ?? null);
  const bRowHl = b.rows.map((_, i) => b.rowHighlights?.[i] ?? null);

  for (const [i, j] of matched) {
    const width = Math.max(a.rows[i].length, b.rows[j].length);
    for (let c = keyed ? 1 : 0; c < width; c++) {
      if (!sameCell(a.rows[i][c], b.rows[j][c])) {
        if (c < aCells[i].length) {
          aCells[i][c] = 'warn';
        }
        if (c < bCells[j].length) {
          bCells[j][c] = 'warn';
        }
      }
    }
  }
  for (const i of onlyA) {
    aRowHl[i] = 'danger';
  }
  for (const j of onlyB) {
    bRowHl[j] = 'success';
  }

  return [
    { ...a, cellHighlights: aCells, rowHighlights: aRowHl },
    { ...b, cellHighlights: bCells, rowHighlights: bRowHl }
  ];
}

// --- Generic (json and anything unrecognised) ------------------------------

function pathLabel(change: FieldChange): string {
  const path = change.path || change.field;
  return change.field === 'output' || !change.path
    ? path
    : `${change.field} · ${path}`;
}

function genericLines(changes: FieldChange[]): SummaryLine[] {
  const order = { output: 0, input: 1, metadata: 2, alerts: 3, description: 4 };
  return [...changes]
    .filter((c) => c.field !== 'alerts')
    .sort((x, y) => order[x.field] - order[y.field])
    .map((c) =>
      c.kind === 'added'
        ? valueLine(pathLabel(c), undefined, c.b)
        : c.kind === 'removed'
          ? valueLine(pathLabel(c), c.a, undefined)
          : valueLine(pathLabel(c), c.a, c.b)
    );
}

function tableFieldLines(a: Span, b: Span): SummaryLine[] | null {
  for (const field of ['output', 'input'] as const) {
    const ta = asTableLike(a[field]);
    const tb = asTableLike(b[field]);
    if (ta && tb) {
      return tableLines(ta, tb);
    }
  }
  return null;
}

function countDiffering(pairs: SpanPair[]): number {
  let n = 0;
  for (const p of pairs) {
    if (p.kind !== 'same') {
      n++;
    }
    n += countDiffering(p.children);
  }
  return n;
}

export function summariseChange(pair: SpanPair): ChangeSummary {
  const lines: SummaryLine[] = [];

  if (pair.kind === 'changed') {
    const { a, b, changes } = pair;
    lines.push(...alertLines(a, b));

    let typed: SummaryLine[] | null;
    if (a.type === 'message') {
      typed = messageLines(a, b);
    } else if (a.type === 'http') {
      typed = httpLines(a, b);
    } else if (a.type === 'llm') {
      typed = llmLines(a, b);
    } else if (a.type === 'db') {
      typed = dbLines(a, b);
    } else if (a.type === 'chart') {
      typed = changes.some((c) => c.field === 'output' || c.field === 'input')
        ? [{ kind: 'note', text: 'Chart data differs' }]
        : [];
    } else if (a.type === 'image') {
      typed = changes.some((c) => c.field === 'output' || c.field === 'input')
        ? [{ kind: 'note', text: 'Image differs' }]
        : [];
    } else {
      typed = tableFieldLines(a, b);
    }

    lines.push(...(typed ?? genericLines(changes)));

    // Never show a changed step with no reason.
    if (lines.length === 0) {
      if (changes.some((c) => c.field === 'description')) {
        lines.push({ kind: 'note', text: 'Description changed' });
      } else {
        lines.push(...genericLines(changes));
      }
    }
  }

  const inside = countDiffering(pair.children);
  if (inside > 0) {
    lines.push({
      kind: 'note',
      text: `${plural(inside, 'step')} inside differ${inside === 1 ? 's' : ''}`
    });
  }

  return {
    lines: lines.slice(0, MAX_LINES),
    hidden: Math.max(0, lines.length - MAX_LINES)
  };
}

// --- Outcome ---------------------------------------------------------------

export type Outcome =
  | { kind: 'sameStep'; pair: Extract<SpanPair, { kind: 'same' | 'changed' }> }
  | { kind: 'differentSteps'; a: Span | null; b: Span | null };

function hasSide(p: SpanPair, side: 'a' | 'b'): boolean {
  return side === 'a' ? p.kind !== 'onlyB' : p.kind !== 'onlyA';
}

// A trailing group has no result of its own, so recurse into it.
function lastStep(pairs: SpanPair[], side: 'a' | 'b'): SpanPair | null {
  for (let i = pairs.length - 1; i >= 0; i--) {
    const p = pairs[i];
    if (hasSide(p, side)) {
      return lastStep(p.children, side) ?? p;
    }
  }
  return null;
}

// The last step stands in for the outcome until the SDK can mark one
// explicitly.
export function findOutcome(diff: TraceDiff): Outcome | null {
  const la = lastStep(diff.root, 'a');
  const lb = lastStep(diff.root, 'b');
  if (!la && !lb) {
    return null;
  }

  if (la && la === lb && (la.kind === 'same' || la.kind === 'changed')) {
    return { kind: 'sameStep', pair: la };
  }

  const spanOf = (p: SpanPair | null, side: 'a' | 'b'): Span | null => {
    if (!p) {
      return null;
    }
    if (side === 'a') {
      return p.kind === 'onlyB' ? null : p.a;
    }
    return p.kind === 'onlyA' ? null : p.b;
  };
  return { kind: 'differentSteps', a: spanOf(la, 'a'), b: spanOf(lb, 'b') };
}

export type Fact = { key: string; value: string };

// Text for message/LLM steps, otherwise the output's scalar fields.
export type StepResult = { text: string | null; facts: Fact[] };

const MAX_FACTS = 6;

export function stepResult(span: Span): StepResult {
  if (span.type === 'message') {
    const text = get(span.output, 'text');
    return { text: typeof text === 'string' ? text : null, facts: [] };
  }
  if (span.type === 'llm') {
    return { text: llmText(span.output), facts: [] };
  }
  if (span.type === 'http') {
    const status = get(span.output, 'status');
    return {
      text: null,
      facts:
        typeof status === 'number'
          ? [{ key: 'status', value: String(status) }]
          : []
    };
  }
  const out = span.output;
  if (
    out === null ||
    out === undefined ||
    isTableLike(out) ||
    isCalculationSide(out)
  ) {
    return { text: null, facts: [] };
  }
  if (typeof out !== 'object' || isRedacted(out)) {
    return { text: humanValue(out), facts: [] };
  }
  if (!isPlainObject(out)) {
    return { text: null, facts: [] };
  }
  const facts = Object.entries(out)
    .filter(([, v]) => v === null || typeof v !== 'object' || isRedacted(v))
    .slice(0, MAX_FACTS)
    .map(([key, v]) => ({ key, value: humanValue(v) }));
  return { text: null, facts };
}
