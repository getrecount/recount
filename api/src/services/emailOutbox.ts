// Sends the emails queued in a table: report_deliveries, or alert_emails, which
// shares its queueing columns. Every API task runs this. SKIP LOCKED plus a
// lease means a task dying mid-send leaves the email to be retried; the
// idempotency key prevents duplicate sends.

import {
  and,
  asc,
  eq,
  gte,
  inArray,
  isNull,
  lt,
  lte,
  or,
  sql
} from 'drizzle-orm';
import type { alertEmails, reportDeliveries } from 'db';

import type defaultDb from './database';
import logger from './logger';

export const MAX_ATTEMPTS = 5;
// Longer than any send, so an email is never claimed twice mid-send.
export const LEASE_MS = 5 * 60_000;
const RETRY_DELAYS_MS = [1, 5, 15, 60].map((m) => m * 60_000);
const BATCH = 25;
const SEND_EVERY_MS = 30_000;

const GAVE_UP = 'Sending failed after repeated attempts';

type OutboxTable = typeof reportDeliveries | typeof alertEmails;

export function createOutbox<T extends OutboxTable>({
  db,
  table,
  name,
  send
}: {
  db: typeof defaultDb;
  table: T;
  // For logs: "Report email".
  name: string;
  send: (email: T['$inferSelect']) => Promise<void>;
}) {
  // Only the shared columns are used, which Drizzle can't express over a union.
  const t = table as typeof alertEmails;

  async function claim(now: Date): Promise<T['$inferSelect'][]> {
    const due = and(
      eq(t.status, 'pending'),
      or(isNull(t.nextAttemptAt), lte(t.nextAttemptAt, now))
    );
    // Attempts exhausted and the last never reported back: it died.
    await db
      .update(t)
      .set({
        status: 'failed',
        errorMessage: sql`coalesce(${t.errorMessage}, ${GAVE_UP})`
      })
      .where(and(due, gte(t.attempts, MAX_ATTEMPTS)));

    const next = db
      .select({ id: t.id })
      .from(t)
      .where(and(due, lt(t.attempts, MAX_ATTEMPTS)))
      .orderBy(asc(t.dateCreated))
      .limit(BATCH)
      .for('update', { skipLocked: true });
    return db
      .update(t)
      .set({
        attempts: sql`${t.attempts} + 1`,
        nextAttemptAt: new Date(now.getTime() + LEASE_MS)
      })
      .where(inArray(t.id, next))
      .returning();
  }

  async function markSent(id: string, now: Date) {
    await db
      .update(t)
      .set({ status: 'sent', dateSent: now, errorMessage: null })
      .where(eq(t.id, id));
  }

  async function markFailed(
    email: { id: string; attempts: number },
    err: unknown,
    now: Date
  ) {
    const message = err instanceof Error ? err.message : String(err);
    const last = email.attempts >= MAX_ATTEMPTS;
    await db
      .update(t)
      .set(
        last
          ? { status: 'failed', errorMessage: message }
          : {
              errorMessage: message,
              nextAttemptAt: new Date(
                now.getTime() + RETRY_DELAYS_MS[email.attempts - 1]
              )
            }
      )
      .where(eq(t.id, email.id));
    return last;
  }

  async function sendDue(
    now: () => Date = () => new Date()
  ): Promise<{ sent: number; failed: number; retrying: number }> {
    const counts = { sent: 0, failed: 0, retrying: 0 };
    for (;;) {
      const batch = await claim(now());
      if (batch.length === 0) {
        return counts;
      }
      for (const email of batch) {
        try {
          await send(email);
          await markSent(email.id, now());
          counts.sent++;
        } catch (err) {
          logger.warn(`${name} failed`, {
            emailId: email.id,
            attempt: email.attempts,
            err
          });
          if (await markFailed(email, err, now())) {
            counts.failed++;
          } else {
            counts.retrying++;
          }
        }
      }
    }
  }

  return { claim, sendDue };
}

// Runs regularly, never two at once. Returns a stop function.
export function startSending(
  name: string,
  sendDue: () => Promise<{ sent: number; failed: number; retrying: number }>
): () => void {
  let running = false;
  const timer = setInterval(async () => {
    if (running) {
      return;
    }
    running = true;
    try {
      const counts = await sendDue();
      if (counts.sent + counts.failed + counts.retrying > 0) {
        logger.info(`${name}s`, counts);
      }
    } catch (err) {
      logger.error(`Sending ${name.toLowerCase()}s failed`, { err });
    } finally {
      running = false;
    }
  }, SEND_EVERY_MS);
  timer.unref();
  return () => clearInterval(timer);
}
