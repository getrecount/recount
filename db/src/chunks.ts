// For statements with a parameter or more per row: Postgres takes at most
// 65,535, and Drizzle overflows the stack building very long ones.
export function chunks<T>(rows: T[], size = 1000): T[][] {
  const result: T[][] = [];
  for (let i = 0; i < rows.length; i += size) {
    result.push(rows.slice(i, i + size));
  }
  return result;
}
