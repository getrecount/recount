import fs from 'fs';
import path from 'path';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';

// The core's migrations, then each plugin's (plugins may reference core
// tables). Each plugin folder is named for its Postgres schema, which also
// holds its own migration journal.
export function pluginMigrationFolders(
  root: string
): { schema: string; folder: string }[] {
  const dir = path.join(root, 'plugins');
  if (!fs.existsSync(dir)) {
    return [];
  }
  return fs
    .readdirSync(dir, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name)
    .sort()
    .map((schema) => ({ schema, folder: path.join(dir, schema) }));
}

export const handler = async () => {
  const pool = new Pool({
    connectionString: process.env.DATABASE_URL!,
    ssl: { rejectUnauthorized: false }
  });
  const db = drizzle(pool);
  await migrate(db, { migrationsFolder: path.join(__dirname, 'drizzle') });
  for (const { schema, folder } of pluginMigrationFolders(__dirname)) {
    await migrate(db, {
      migrationsFolder: folder,
      migrationsSchema: schema,
      migrationsTable: '__drizzle_migrations'
    });
  }
  await pool.end();
};
