import { and, or, sql, type SQL, type SQLWrapper } from 'drizzle-orm';

// Each key matches any of its values (a run has one value per key), and keys
// combine per `match`.
export type MetadataMatch = 'all' | 'any';

export type MetadataFilters = {
  values: Record<string, string[]>;
  match: MetadataMatch;
};

// Each pair is its own condition on every scanned trace. A guard against
// deliberately expensive requests, well above the dashboard's own limit (50).
export const MAX_METADATA_FILTERS = 100;

// From repeated `filter` query params. Keyless pairs are dropped; values may
// contain colons. Undefined when empty.
export function parseMetadataFilters(
  pairs: string[],
  match: MetadataMatch = 'all'
): MetadataFilters | undefined {
  // A Map, since keys like `__proto__` or `constructor` would hit inherited
  // properties on an object.
  const byKey = new Map<string, string[]>();
  for (const pair of pairs) {
    const idx = pair.indexOf(':');
    if (idx <= 0) {
      continue;
    }
    const key = pair.slice(0, idx);
    const value = pair.slice(idx + 1);
    const list = byKey.get(key) ?? [];
    if (!list.includes(value)) {
      list.push(value);
    }
    byKey.set(key, list);
  }
  // fromEntries defines own properties, `__proto__` included.
  return byKey.size > 0
    ? { values: Object.fromEntries(byKey), match }
    : undefined;
}

export function hasMetadataFilters(
  filters: MetadataFilters | undefined
): filters is MetadataFilters {
  return !!filters && Object.keys(filters.values).length > 0;
}

// For keys that aren't metadata (e.g. environment) and apply regardless of `match`.
export function withoutFilterKey(
  filters: MetadataFilters | undefined,
  key: string
): { filters: MetadataFilters | undefined; values: string[] | undefined } {
  if (!filters || !Object.hasOwn(filters.values, key)) {
    return { filters, values: undefined };
  }
  const { [key]: values, ...rest } = filters.values;
  return {
    filters:
      Object.keys(rest).length > 0 ? { ...filters, values: rest } : undefined,
    values
  };
}

// Keys and values are bound parameters. With `any`, the OR is parenthesised so
// anything ANDed with it (portal restrictions) still holds.
export function metadataFilterCondition(
  column: SQLWrapper,
  filters: MetadataFilters | undefined
): SQL | undefined {
  if (!hasMetadataFilters(filters)) {
    return undefined;
  }
  const keys = Object.entries(filters.values).map(([key, values]) =>
    values.length === 1
      ? sql`${column}->>${key} = ${values[0]}`
      : sql`${column}->>${key} in (${sql.join(
          values.map((v) => sql`${v}`),
          sql`, `
        )})`
  );
  return filters.match === 'any' ? or(...keys) : and(...keys);
}

// Keys pinned to a single value for every run, so a breakdown says nothing.
export function pinnedFilterKeys(
  filters: MetadataFilters | undefined
): string[] {
  const entries = Object.entries(filters?.values ?? {});
  if (filters?.match === 'any' && entries.length > 1) {
    return [];
  }
  return entries
    .filter(([, values]) => values.length === 1)
    .map(([key]) => key);
}
