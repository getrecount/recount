import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from 'db';

const dbUrl = process.env.DATABASE_URL;
if (!dbUrl) {
  throw new Error('DATABASE_URL not set');
}

// pg's default of 10 unless DATABASE_POOL_SIZE is set. The worker needs more, as
// each listener and running job holds a connection.
function poolSize(value: string | undefined): number {
  if (!value) {
    return 10;
  }
  const size = Number(value);
  if (!Number.isInteger(size) || size < 1) {
    throw new Error(
      `DATABASE_POOL_SIZE must be a whole number of connections, not "${value}"`
    );
  }
  return size;
}

export const pool = new Pool({
  connectionString: dbUrl,
  max: poolSize(process.env.DATABASE_POOL_SIZE),
  // Fail fast rather than queue forever; under load waiters can exhaust memory.
  connectionTimeoutMillis: 5000,
  ssl:
    process.env.NODE_ENV === 'production'
      ? { rejectUnauthorized: false }
      : undefined
});

const db = drizzle(pool, { schema });

export default db;

export function isUniqueViolation(err: unknown): boolean {
  const cause = (err as { cause?: { message?: string } })?.cause;
  return (
    typeof cause?.message === 'string' &&
    cause.message.includes('duplicate key value violates unique constraint')
  );
}

export function isForeignKeyViolation(err: unknown): boolean {
  const cause = (err as { cause?: { message?: string } })?.cause;
  return (
    typeof cause?.message === 'string' &&
    cause.message.includes('violates foreign key constraint')
  );
}
