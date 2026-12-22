import type { Logger } from '../log';
import type { WaitResult, Wakeup } from '../wait';
import type { PoolClientLike } from './types';

export type ListenClient = PoolClientLike & {
  on(
    event: 'notification',
    listener: (message: { channel: string; payload?: string }) => void
  ): unknown;
  on(event: 'error', listener: (err: Error) => void): unknown;
};

export type ListenPool = { connect(): Promise<ListenClient> };

const MIN_RETRY_MS = 1000;
const MAX_RETRY_MS = 30_000;

// Wakes waiters on a key when Postgres NOTIFYs it, so workers act on nudges at
// once instead of at their next poll. Holds one pooled connection and
// reconnects if it's lost. Notifications during a reconnect are missed, so
// every wait needs a timeout.
export class NotificationListener implements Wakeup {
  private client: ListenClient | null = null;
  private stopped = false;
  private retryTimer: NodeJS.Timeout | null = null;
  // Keys notified with nothing waiting, so a nudge during the work isn't lost.
  private readonly pending = new Set<string>();
  private readonly waiters = new Map<string, Set<() => void>>();

  constructor(
    private readonly pool: ListenPool,
    private readonly channel: string,
    private readonly log: Logger = console
  ) {
    if (!/^[a-z_][a-z0-9_]*$/.test(channel)) {
      throw new Error(`Not a channel name: ${channel}`);
    }
  }

  start(): void {
    void this.connect(MIN_RETRY_MS);
  }

  async stop(): Promise<void> {
    this.stopped = true;
    if (this.retryTimer) {
      clearTimeout(this.retryTimer);
    }
    const client = this.client;
    this.client = null;
    // Destroyed rather than returned to the pool, which ends the LISTEN.
    client?.release(true);
  }

  wait(
    key: string,
    timeoutMs: number,
    signal?: AbortSignal
  ): Promise<WaitResult> {
    if (signal?.aborted) {
      return Promise.resolve('aborted');
    }
    if (this.pending.delete(key)) {
      return Promise.resolve('notified');
    }
    return new Promise((resolve) => {
      const waiters = this.waiters.get(key) ?? new Set();
      this.waiters.set(key, waiters);
      const finish = (result: WaitResult) => {
        clearTimeout(timer);
        signal?.removeEventListener('abort', onAbort);
        waiters.delete(onNotify);
        resolve(result);
      };
      const onNotify = () => finish('notified');
      const onAbort = () => finish('aborted');
      const timer = setTimeout(() => finish('timeout'), timeoutMs);
      signal?.addEventListener('abort', onAbort, { once: true });
      waiters.add(onNotify);
    });
  }

  // Also called directly when the notifier is in the same process.
  notify(key: string): void {
    const waiters = this.waiters.get(key);
    if (waiters?.size) {
      for (const wake of [...waiters]) {
        wake();
      }
    } else {
      this.pending.add(key);
    }
  }

  private async connect(retryMs: number): Promise<void> {
    if (this.stopped) {
      return;
    }
    let client: ListenClient | null = null;
    try {
      client = await this.pool.connect();
      const connected = client;
      connected.on('notification', ({ channel, payload }) => {
        if (channel === this.channel) {
          this.notify(payload ?? '');
        }
      });
      connected.on('error', (err) => this.lost(connected, err));
      await connected.query(`LISTEN ${this.channel}`);
      if (this.stopped) {
        connected.release(true);
        return;
      }
      this.client = connected;
    } catch (err) {
      client?.release(true);
      this.log.error(
        `Listening on ${this.channel} failed; trying again in ${retryMs / 1000}s`,
        { err }
      );
      this.retryTimer = setTimeout(
        () => void this.connect(Math.min(retryMs * 2, MAX_RETRY_MS)),
        retryMs
      );
    }
  }

  private lost(client: ListenClient, err: Error): void {
    if (this.client !== client) {
      return;
    }
    this.client = null;
    client.release(true);
    this.log.error(`Lost the connection listening on ${this.channel}`, {
      err
    });
    void this.connect(MIN_RETRY_MS);
  }
}
