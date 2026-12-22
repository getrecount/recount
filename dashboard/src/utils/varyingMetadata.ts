// Keys whose values differ between rows, in first-seen order.
export function varyingMetadataKeys(
  rows: { metadata: Record<string, unknown> | null }[]
): string[] {
  const values = new Map<string, Set<string>>();
  for (const row of rows) {
    for (const [key, value] of Object.entries(row.metadata ?? {})) {
      const seen = values.get(key) ?? new Set<string>();
      seen.add(JSON.stringify(value));
      values.set(key, seen);
    }
  }
  return [...values.entries()]
    .filter(
      ([key, seen]) =>
        seen.size > 1 ||
        // Missing on some rows counts as differing.
        rows.some((row) => !(key in (row.metadata ?? {})))
    )
    .map(([key]) => key);
}
