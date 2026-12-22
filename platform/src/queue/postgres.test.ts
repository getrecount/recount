import path from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  test,
  vi
} from 'vitest';

import type { Queryable } from '../postgres/types';
import type { Wakeup } from '../wait';
import { postgresQueue, QUEUE_CHANNEL } from './postgres';
import type { ConsumeHandlers } from './types';

let client: PGlite;
let db: Queryable;

beforeAll(async () => {
  client = new PGlite();
  await migrate(drizzle(client), {
    migrationsFolder: path.join(import.meta.dirname, '../../../db/drizzle')
  });
  db = client;
});

afterAll(async () => {
  await client.close();
});

beforeEach(async () => {
  await client.query('delete from queue_messages');
});

const log = { info: vi.fn(), error: vi.fn() };

type Row = { body: string; receive_count: number; hidden: boolean };
async function rows(): Promise<Row[]> {
  const { rows } = await client.query<Row>(
    `select body, receive_count, visible_at > now() as hidden
       from queue_messages order by id`
  );
  return rows;
}

// Stops once the queue is empty.
async function drain(handlers: ConsumeHandlers) {
  const controller = new AbortController();
  const stopWhenEmpty: Wakeup = {
    async wait() {
      controller.abort();
      return 'aborted';
    }
  };
  await postgresQueue({ db, name: 'ingest', log }).consume(handlers, {
    signal: controller.signal,
    wakeup: stopWhenEmpty
  });
}

function handlers(handle: ConsumeHandlers['handle'] = async () => {}) {
  return { handle: vi.fn(handle), deadLetter: vi.fn(async () => {}) };
}

describe('postgresQueue', () => {
  test('sends a message, notifying consumers', async () => {
    const heard: string[] = [];
    await client.listen(QUEUE_CHANNEL, (payload) => heard.push(payload));
    const queue = postgresQueue({ db, name: 'ingest', log });

    await queue.send('{"trace":1}');

    expect(await rows()).toEqual([
      { body: '{"trace":1}', receive_count: 0, hidden: false }
    ]);
    await vi.waitFor(() => expect(heard).toEqual(['ingest']));
    await client.unlisten(QUEUE_CHANNEL);
  });

  test('handles messages oldest first, and deletes them', async () => {
    const queue = postgresQueue({ db, name: 'ingest', log });
    await queue.send('a');
    await queue.send('b');
    const h = handlers();

    await drain(h);

    expect(h.handle.mock.calls).toEqual([['a'], ['b']]);
    expect(await rows()).toEqual([]);
  });

  test("leaves other queues' messages alone", async () => {
    await postgresQueue({ db, name: 'other', log }).send('x');
    const h = handlers();

    await drain(h);

    expect(h.handle).not.toHaveBeenCalled();
    expect(await rows()).toHaveLength(1);
  });

  test('retries a failed message later, then dead-letters it', async () => {
    const queue = postgresQueue({ db, name: 'ingest', log });
    await queue.send('bad');
    const h = handlers(async () => {
      throw new Error('database down');
    });

    await drain(h);
    expect(await rows()).toEqual([
      { body: 'bad', receive_count: 1, hidden: true }
    ]);

    // The third failure dead-letters it.
    for (const receives of [2, 3]) {
      await client.query('update queue_messages set visible_at = now()');
      await drain(h);
      if (receives < 3) {
        expect((await rows())[0].receive_count).toBe(receives);
      }
    }
    expect(h.handle).toHaveBeenCalledTimes(3);
    expect(h.deadLetter).toHaveBeenCalledWith('bad');
    expect(await rows()).toEqual([]);
  });

  test('dead-letters a message received too often whose consumer died', async () => {
    const queue = postgresQueue({ db, name: 'ingest', log });
    await queue.send('poison');
    await client.query('update queue_messages set receive_count = 3');
    const h = handlers();

    await drain(h);

    expect(h.handle).not.toHaveBeenCalled();
    expect(h.deadLetter).toHaveBeenCalledWith('poison');
    expect(await rows()).toEqual([]);
  });

  test('keeps a message whose dead-lettering failed, hidden for now', async () => {
    const queue = postgresQueue({ db, name: 'ingest', log });
    await queue.send('poison');
    await client.query('update queue_messages set receive_count = 3');
    const h = handlers();
    h.deadLetter.mockRejectedValueOnce(new Error('database down'));

    await drain(h);

    expect(await rows()).toEqual([
      { body: 'poison', receive_count: 4, hidden: true }
    ]);
  });

  test('hides a received message from other consumers', async () => {
    const queue = postgresQueue({ db, name: 'ingest', log });
    await queue.send('a');
    let seenBySecond = -1;
    const second = handlers();

    await drain(
      handlers(async () => {
        await drain(second);
        seenBySecond = second.handle.mock.calls.length;
      })
    );

    expect(seenBySecond).toBe(0);
  });

  test('hands back the rest of a batch when stopped part way', async () => {
    const queue = postgresQueue({ db, name: 'ingest', log });
    await queue.send('a');
    await queue.send('b');
    const controller = new AbortController();
    const h = handlers(async () => controller.abort());

    await queue.consume(h, { signal: controller.signal });

    expect(h.handle.mock.calls).toEqual([['a']]);
    expect(await rows()).toEqual([
      { body: 'b', receive_count: 0, hidden: false }
    ]);
  });
});
