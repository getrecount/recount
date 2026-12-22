import type { MetaFilter } from '@/components/SearchBar';

// Across keys. Values for one key are always either-or. Defaults to 'all'.
export type MetaMatch = 'all' | 'any';

// Below the API's limit, leaving room for the environment filter.
export const MAX_META_FILTERS = 50;

export const META_FILTER_LIMIT_NOTE = `That's the most filters one search can use (${MAX_META_FILTERS}).`;

// `key:value`, one per `filter` param. Entries without a key are dropped.
export function parseMetaFilters(filters: string[]): MetaFilter[] {
  return filters.flatMap((f) => {
    const idx = f.indexOf(':');
    return idx > 0 ? [{ key: f.slice(0, idx), value: f.slice(idx + 1) }] : [];
  });
}

export function formatMetaFilters(filters: MetaFilter[]): string[] {
  return filters.map(({ key, value }) => `${key}:${value}`);
}

// One group per key, in first-seen order.
export function groupMetaFilters(
  filters: MetaFilter[]
): { key: string; values: string[] }[] {
  const byKey = new Map<string, string[]>();
  for (const { key, value } of filters) {
    const values = byKey.get(key) ?? [];
    if (!values.includes(value)) {
      values.push(value);
    }
    byKey.set(key, values);
  }
  return [...byKey].map(([key, values]) => ({ key, values }));
}

// Distinct values, so repeats in a hand-edited URL count once.
export function countMetaFilters(filters: MetaFilter[]): number {
  return groupMetaFilters(filters).reduce((n, g) => n + g.values.length, 0);
}

// `match` is only sent when not the default.
export function appendMetaFilters(
  params: URLSearchParams,
  filter: string[] | undefined,
  match: MetaMatch | undefined
) {
  for (const f of filter ?? []) {
    params.append('filter', f);
  }
  if (filter?.length && match === 'any') {
    params.set('match', 'any');
  }
}
