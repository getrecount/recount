import { EventEmitter } from 'node:events';
import { afterEach, describe, expect, test, vi } from 'vitest';

import { NotificationListener, type ListenClient } from './listener';

class FakeClient extends EventEmitter {
  queries: string[] = [];
  released: (boolean | Error | undefined)[] = [];
  async query<T>(text: string) {
    this.queries.push(text);
    return { rows: [] as T[] };
  }
  release(destroy?: boolean | Error) {
    this.released.push(destroy);
  }
}

function fakePool() {
  const clients: FakeClient[] = [];
  return {
    clients,
    async connect() {
      const client = new FakeClient();
      clients.push(client);
      return client as unknown as ListenClient;
    }
  };
}

const log = { info: vi.fn(), error: vi.fn() };
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

afterEach(() => {
  vi.useRealTimers();
});

describe('NotificationListener', () => {
  test('listens on its channel, and wakes waits for the key notified', async () => {
    const pool = fakePool();
    const listener = new NotificationListener(pool, 'recount_jobs', log);
    listener.start();
    await flush();
    expect(pool.clients[0].queries).toEqual(['LISTEN recount_jobs']);

    const reports = listener.wait('reports', 60_000);
    const purge = listener.wait('purge', 10);
    pool.clients[0].emit('notification', {
      channel: 'recount_jobs',
      payload: 'reports'
    });
    pool.clients[0].emit('notification', {
      channel: 'other',
      payload: 'purge'
    });

    expect(await reports).toBe('notified');
    expect(await purge).toBe('timeout');
    await listener.stop();
    expect(pool.clients[0].released).toEqual([true]);
  });

  test("keeps a notification nothing's waiting for, for the next wait", async () => {
    const listener = new NotificationListener(fakePool(), 'recount_jobs', log);
    listener.notify('reports');
    expect(await listener.wait('reports', 60_000)).toBe('notified');
    expect(await listener.wait('reports', 1)).toBe('timeout');
  });

  test('ends a wait when the signal aborts', async () => {
    const listener = new NotificationListener(fakePool(), 'recount_jobs', log);
    const controller = new AbortController();
    const waiting = listener.wait('reports', 60_000, controller.signal);
    controller.abort();
    expect(await waiting).toBe('aborted');
  });

  test('connects again when its connection is lost', async () => {
    const pool = fakePool();
    const listener = new NotificationListener(pool, 'recount_jobs', log);
    listener.start();
    await flush();

    pool.clients[0].emit('error', new Error('terminated'));
    await flush();

    expect(pool.clients[0].released).toEqual([true]);
    expect(pool.clients).toHaveLength(2);
    expect(pool.clients[1].queries).toEqual(['LISTEN recount_jobs']);
    await listener.stop();
  });

  test('tries again later when it cannot connect', async () => {
    vi.useFakeTimers();
    let attempts = 0;
    const pool = {
      async connect(): Promise<ListenClient> {
        attempts++;
        throw new Error('ECONNREFUSED');
      }
    };
    const listener = new NotificationListener(pool, 'recount_jobs', log);
    listener.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(attempts).toBe(1);
    await vi.advanceTimersByTimeAsync(1000);
    expect(attempts).toBe(2);
    await vi.advanceTimersByTimeAsync(2000);
    expect(attempts).toBe(3);
    await listener.stop();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(attempts).toBe(3);
  });

  test('refuses a channel name it would have to quote', () => {
    expect(
      () => new NotificationListener(fakePool(), 'jobs; drop table x', log)
    ).toThrow('Not a channel name');
  });
});
