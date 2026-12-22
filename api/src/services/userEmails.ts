import { sql, type InferSelectModel } from 'drizzle-orm';
import { users } from 'db';

import db from './database';

// Case-insensitive: an address is one account. `email` is already lowercased.
export async function findUserByEmail(
  email: string,
  executor: Pick<typeof db, 'select'> = db
): Promise<InferSelectModel<typeof users> | null> {
  const [user] = await executor
    .select()
    .from(users)
    .where(sql`lower(${users.email}) = ${email}`)
    .limit(1);
  return user ?? null;
}
