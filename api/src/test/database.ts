// Stands in for services/database: PGlite with the real migrations, so tests
// exercise the queries themselves.
//
//   vi.mock('./database', async () =>
//     (await import('@/test/database')).mockDatabase()
//   );
import path from 'node:path';
import { vi } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import * as schema from 'db';

export async function mockDatabase() {
  // The real module, for its error checks. Its pool never connects.
  process.env.DATABASE_URL ??= 'postgres://unused.invalid/unused';
  const { isUniqueViolation, isForeignKeyViolation } = await vi.importActual<
    typeof import('@/services/database')
  >('@/services/database');

  const db = drizzle(new PGlite(), { schema });
  await migrate(db, {
    migrationsFolder: path.resolve(__dirname, '../../../db/drizzle')
  });
  return { default: db, isUniqueViolation, isForeignKeyViolation };
}
