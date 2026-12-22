import type { Logger } from '../log';
import type { Queryable } from '../postgres/types';
import { timerWakeup } from '../wait';
import { MAX_RECEIVES, type ConsumeHandlers, type Queue } from './types';

// Consumers LISTEN here to hear of new messages at once; the payload is the
// queue's name.
export const QUEUE_CHANNEL = 'recount_queue';

export type PostgresQueueOptions = {
  db: Queryable;
  name: string;
  log?: Logger;
  // Must outlast handling a whole batch.
  visibilityTimeoutMs?: number;
  batchSize?: number;
  idlePollMs?: number;
  maxReceives?: number;
};

const RETRY_BASE_MS = 10_000;

// Postgres as the queue, for deployments without SQS, with SQS's semantics: at
// least once, retried with backoff, dead-lettered after maxReceives.
export function postgresQueue({
  db,
  name,
  log = console,
  visibilityTimeoutMs = 120_000,
  batchSize = 10,
  idlePollMs = 20_000,
  maxReceives = MAX_RECEIVES
}: PostgresQueueOptions): Queue {
  // SKIP LOCKED keeps two consumers from claiming the same message.
  async function receive() {
    const { rows } = await db.query<{
      id: string;
      body: string;
      receive_count: number;
    }>(
      `update queue_messages m
          set receive_count = m.receive_count + 1,
              visible_at = now() + make_interval(secs => $3)
         from (select id from queue_messages
                where queue = $1 and visible_at <= now()
                order by visible_at, id
                limit $2
                for update skip locked) due
        where m.id = due.id
    returning m.id, m.body, m.receive_count`,
      [name, batchSize, visibilityTimeoutMs / 1000]
    );
    return rows.sort((a, b) => Number(a.id) - Number(b.id));
  }

  async function remove(id: string) {
    await db.query('delete from queue_messages where id = $1', [id]);
  }

  // Handed back for another consumer now, not counted as received.
  async function release(ids: string[]) {
    await db.query(
      `update queue_messages
          set visible_at = now(), receive_count = receive_count - 1
        where id = any($1)`,
      [ids]
    );
  }

  async function retryLater(id: string, receiveCount: number) {
    const delayMs = Math.min(
      RETRY_BASE_MS * 2 ** (receiveCount - 1),
      visibilityTimeoutMs
    );
    await db.query(
      'update queue_messages set visible_at = now() + make_interval(secs => $2) where id = $1',
      [id, delayMs / 1000]
    );
  }

  async function deadLetter(
    id: string,
    body: string,
    handlers: ConsumeHandlers
  ) {
    try {
      await handlers.deadLetter(body);
      await remove(id);
    } catch (err) {
      // Stays hidden until its visibility timeout passes, then is retried.
      log.error(`Dead-lettering message ${id} on ${name} failed`, { err });
    }
  }

  return {
    async send(body) {
      await db.query(
        `with inserted as (
           insert into queue_messages (queue, body) values ($1, $2) returning id
         )
         select pg_notify($3, $1) from inserted`,
        [name, body, QUEUE_CHANNEL]
      );
    },

    async consume(handlers, { signal, wakeup = timerWakeup }) {
      while (!signal.aborted) {
        let messages: Awaited<ReturnType<typeof receive>>;
        try {
          messages = await receive();
        } catch (err) {
          log.error(`Receiving from ${name} failed`, { err });
          await timerWakeup.wait(name, idlePollMs, signal);
          continue;
        }
        if (messages.length === 0) {
          await wakeup.wait(name, idlePollMs, signal);
          continue;
        }
        for (const [i, message] of messages.entries()) {
          if (signal.aborted) {
            await release(messages.slice(i).map((m) => m.id)).catch(
              (err: unknown) =>
                log.error(`Couldn't hand back messages on ${name}`, { err })
            );
            return;
          }
          const { id, body, receive_count: receiveCount } = message;
          // Received before and never resolved: its consumer died, perhaps
          // because of it.
          if (receiveCount > maxReceives) {
            await deadLetter(id, body, handlers);
            continue;
          }
          try {
            await handlers.handle(body);
          } catch (err) {
            log.error(`Message ${id} on ${name} failed`, { err });
            if (receiveCount >= maxReceives) {
              await deadLetter(id, body, handlers);
            } else {
              await retryLater(id, receiveCount).catch((retryErr: unknown) =>
                log.error(`Couldn't schedule message ${id}'s retry`, {
                  err: retryErr
                })
              );
            }
            continue;
          }
          await remove(id).catch((err: unknown) =>
            // Redelivered once its visibility timeout passes (at-least-once).
            log.error(`Couldn't delete handled message ${id}`, { err })
          );
        }
      }
    }
  };
}
