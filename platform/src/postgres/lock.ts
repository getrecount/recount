import type { PoolLike } from './types';

// A vanished worker (frozen Lambda, killed container) is otherwise only noticed
// by TCP keepalives after the OS default of ~2 hours. These free its lock in
// ~90s.
const KEEPALIVES = `select
  set_config('tcp_keepalives_idle', '60', false),
  set_config('tcp_keepalives_interval', '10', false),
  set_config('tcp_keepalives_count', '3', false)`;

// Runs fn only while holding a session advisory lock on its own connection;
// returns 'busy' at once if another holds it. A dead worker's connection
// releases it.
export async function withAdvisoryLock<T>(
  pool: PoolLike,
  key: string,
  fn: () => Promise<T>
): Promise<T | 'busy'> {
  const client = await pool.connect();
  let locked = false;
  try {
    await client.query(KEEPALIVES);
    const { rows } = await client.query<{ locked: boolean }>(
      'select pg_try_advisory_lock(hashtext($1)) as locked',
      [key]
    );
    locked = rows[0]?.locked === true;
    if (!locked) {
      return 'busy';
    }
    return await fn();
  } finally {
    if (!locked) {
      client.release();
    } else {
      try {
        await client.query('select pg_advisory_unlock(hashtext($1))', [key]);
        client.release();
      } catch {
        // Destroying the connection releases the lock.
        client.release(true);
      }
    }
  }
}
