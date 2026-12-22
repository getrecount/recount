import type { Wakeup } from '../wait';

export type MessageHandler = (body: string) => Promise<void>;

export type ConsumeHandlers = {
  // Throwing hands it back, to be received again later.
  handle: MessageHandler;
  // For a message received too many times (a dead-letter queue). Throwing
  // leaves
  // it to be dead-lettered again later.
  deadLetter: MessageHandler;
};

export type ConsumeOptions = {
  // Resolves once the message under way is done.
  signal: AbortSignal;
  // Postgres queues wait on this while empty; without it they poll. SQS doesn't
  // need it.
  wakeup?: Wakeup;
};

export interface Queue {
  send(body: string): Promise<void>;
  consume(handlers: ConsumeHandlers, options: ConsumeOptions): Promise<void>;
}

// For Postgres. An SQS queue's own redrive policy should match.
export const MAX_RECEIVES = 3;
