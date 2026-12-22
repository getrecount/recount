import type {
  Block,
  Filter,
  Period,
  ReportRecords,
  TemplateDefinition
} from '@/types/report';

export const BLOCK_LABELS: Record<Block['type'], string> = {
  cover: 'Cover',
  summary: 'Summary',
  needs_attention: 'Needs attention',
  kpis: 'KPIs',
  chart: 'Chart',
  table: 'Table',
  exceptions: 'Exceptions',
  changes: 'Changes',
  text: 'Text',
  methodology: 'Methodology',
  data_integrity: 'Data integrity'
};

export function blockTitle(block: Block): string | null {
  return 'title' in block && block.title ? block.title : null;
}

// Also drops traces, methodology and data integrity, which the API rejects
// without records.
export function withoutRecords(
  definition: TemplateDefinition
): TemplateDefinition {
  const { records: _records, includeTraces: _traces, ...rest } = definition;
  return {
    ...rest,
    blocks: rest.blocks.filter(
      (b) => b.type !== 'methodology' && b.type !== 'data_integrity'
    )
  };
}

// --- Comparing two saved versions ---

export type ItemChange = 'same' | 'added' | 'removed' | 'changed' | 'moved';

// `item` is the newer version (older, if removed). Moved and changed reads
// as changed.
export type ItemDiff<T> = { item: T; change: ItemChange; fields: string[] };

export type DefinitionDiff = {
  period: { from: Period; to: Period } | null;
  scope: { added: Filter[]; removed: Filter[] };
  // The newer version's blocks in order, then the ones it removed.
  blocks: ItemDiff<Block>[];
  records: ItemDiff<ReportRecords>[];
  includeTraces: { from: boolean; to: boolean } | null;
};

const same = (a: unknown, b: unknown) =>
  JSON.stringify(a) === JSON.stringify(b);

// jsonb normalises key order, so JSON compares directly.
export const sameDefinition = (a: TemplateDefinition, b: TemplateDefinition) =>
  same(a, b);

// LCS, so moving one block marks only that block as moved.
function inOrder(from: string[], to: string[]): Set<string> {
  const lengths = from.map(() => to.map(() => 0));
  const at = (i: number, j: number) => (i < 0 || j < 0 ? 0 : lengths[i][j]);
  from.forEach((a, i) =>
    to.forEach((b, j) => {
      lengths[i][j] =
        a === b ? at(i - 1, j - 1) + 1 : Math.max(at(i - 1, j), at(i, j - 1));
    })
  );
  const kept = new Set<string>();
  for (let i = from.length - 1, j = to.length - 1; i >= 0 && j >= 0;) {
    if (from[i] === to[j]) {
      kept.add(from[i]);
      i--;
      j--;
    } else if (at(i - 1, j) >= at(i, j - 1)) {
      i--;
    } else {
      j--;
    }
  }
  return kept;
}

function diffItems<T extends { id: string }>(
  from: T[],
  to: T[]
): ItemDiff<T>[] {
  const before = new Map(from.map((item) => [item.id, item]));
  const after = new Set(to.map((item) => item.id));
  const kept = inOrder(
    from.filter((item) => after.has(item.id)).map((item) => item.id),
    to.filter((item) => before.has(item.id)).map((item) => item.id)
  );
  const diffs: ItemDiff<T>[] = to.map((item) => {
    const old = before.get(item.id);
    if (!old) {
      return { item, change: 'added', fields: [] };
    }
    const keys = new Set([...Object.keys(old), ...Object.keys(item)]);
    const fields = [...keys].filter(
      (key) => key !== 'id' && !same(old[key as keyof T], item[key as keyof T])
    );
    return {
      item,
      change:
        fields.length > 0 ? 'changed' : kept.has(item.id) ? 'same' : 'moved',
      fields
    };
  });
  return [
    ...diffs,
    ...from
      .filter((item) => !after.has(item.id))
      .map((item) => ({ item, change: 'removed' as const, fields: [] }))
  ];
}

export function diffDefinitions(
  from: TemplateDefinition,
  to: TemplateDefinition
): DefinitionDiff {
  const inScope = (filters: Filter[], filter: Filter) =>
    filters.some((f) => same(f, filter));
  const traces = {
    from: from.includeTraces ?? false,
    to: to.includeTraces ?? false
  };
  return {
    period: same(from.period, to.period)
      ? null
      : { from: from.period, to: to.period },
    scope: {
      added: to.scope.filter((f) => !inScope(from.scope, f)),
      removed: from.scope.filter((f) => !inScope(to.scope, f))
    },
    blocks: diffItems(from.blocks, to.blocks),
    records: diffItems(from.records ?? [], to.records ?? []),
    includeTraces: traces.from === traces.to ? null : traces
  };
}

const plural = (n: number, one: string, many = `${one}s`) =>
  `${n} ${n === 1 ? one : many}`;

// One line for the history list: "Period changed · 1 block added".
export function summarizeDiff(diff: DefinitionDiff): string {
  const parts: string[] = [];
  if (diff.period) {
    parts.push('Period changed');
  }
  if (diff.scope.added.length > 0 || diff.scope.removed.length > 0) {
    parts.push('Traces included changed');
  }
  const count = (items: ItemDiff<unknown>[], change: ItemChange) =>
    items.filter((d) => d.change === change).length;
  for (const [items, noun] of [
    [diff.blocks, 'block'],
    [diff.records, 'records CSV']
  ] as const) {
    for (const change of ['added', 'removed', 'changed', 'moved'] as const) {
      const n = count(items, change);
      if (n > 0) {
        parts.push(`${plural(n, noun)} ${change}`);
      }
    }
  }
  if (diff.includeTraces) {
    parts.push(diff.includeTraces.to ? 'Traces added' : 'Traces removed');
  }
  if (parts.length === 0) {
    return 'No changes';
  }
  const [first, ...rest] = parts;
  return [first[0].toUpperCase() + first.slice(1), ...rest].join(' · ');
}
