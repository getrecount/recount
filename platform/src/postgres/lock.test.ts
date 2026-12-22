// The real SQL against PGlite; the fakes below cover contention, which needs a
// second session.

import { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { withAdvisoryLock } from './lock';
import type { PoolLike } from './types';

let client: PGlite;

beforeAll(() => {
  client = new PGlite();
});

afterAll(async () => {
  await client.close();
});

const pglitePool = (): PoolLike => ({
  async connect() {
    return {
      query: <T>(text: string, values?: unknown[]) =>
        client.query<T>(text, values),
      release() {}
    };
  }
});

async function lockHeld() {
  const { rows } = await client.query<{ n: number }>(
    "select count(*)::int as n from pg_locks where locktype = 'advisory'"
  );
  return rows[0].n > 0;
}

function fakePool(opts: { locked: boolean; unlockFails?: boolean }) {
  const released: (boolean | Error | undefined)[] = [];
  const pool: PoolLike = {
    async connect() {
      return {
        async query<T>(text: string) {
          if (text.includes('pg_try_advisory_lock')) {
            return { rows: [{ locked: opts.locked }] as T[] };
          }
          if (text.includes('pg_advisory_unlock') && opts.unlockFails) {
            throw new Error('connection lost');
          }
          return { rows: [] };
        },
        release(destroy?: boolean | Error) {
          released.push(destroy);
        }
      };
    }
  };
  return { pool, released };
}

describe('withAdvisoryLock', () => {
  test('asks the server to notice a vanished worker within about 90s', async () => {
    await withAdvisoryLock(pglitePool(), 'job', async () => undefined);
    const { rows } = await client.query<{ idle: string; count: string }>(
      "select current_setting('tcp_keepalives_idle') as idle, current_setting('tcp_keepalives_count') as count"
    );
    expect(rows[0]).toEqual({ idle: '60', count: '3' });
  });

  test('runs the work holding the lock, and releases it after', async () => {
    let heldDuring = false;
    const result = await withAdvisoryLock(pglitePool(), 'job', async () => {
      heldDuring = await lockHeld();
      return 'done';
    });
    expect(result).toBe('done');
    expect(heldDuring).toBe(true);
    expect(await lockHeld()).toBe(false);
  });

  test('releases the lock when the work throws', async () => {
    await expect(
      withAdvisoryLock(pglitePool(), 'job', async () => {
        throw new Error('render failed');
      })
    ).rejects.toThrow('render failed');
    expect(await lockHeld()).toBe(false);
  });

  test('does nothing while another holds the lock', async () => {
    const { pool, released } = fakePool({ locked: false });
    let ran = false;
    const result = await withAdvisoryLock(pool, 'job', async () => {
      ran = true;
    });
    expect(result).toBe('busy');
    expect(ran).toBe(false);
    expect(released).toEqual([undefined]);
  });

  test("closes the connection when the lock can't be released", async () => {
    const { pool, released } = fakePool({ locked: true, unlockFails: true });
    await withAdvisoryLock(pool, 'job', async () => 'done');
    expect(released).toEqual([true]);
  });
});
