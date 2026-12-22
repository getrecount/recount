// Sends the emails scheduled reports queue in report_deliveries. The report
// worker may have no internet access, so every API task runs this instead. SKIP
// LOCKED plus a lease means a task dying mid-send leaves the email to be
// retried; the idempotency key prevents duplicate sends.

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
import { reportDeliveries } from 'db';
import type { DeliveryAudience, DeliveryPayload } from 'reports';

import db from './database';
import logger from './logger';
import { sendReportDelivery } from './email';

export const MAX_ATTEMPTS = 5;
// Longer than any send, so an email is never claimed twice mid-send.
export const LEASE_MS = 5 * 60_000;
const RETRY_DELAYS_MS = [1, 5, 15, 60].map((m) => m * 60_000);
const BATCH = 25;
const SEND_EVERY_MS = 30_000;

const GAVE_UP = 'Sending failed after repeated attempts';

export type ClaimedDelivery = {
  id: string;
  audience: DeliveryAudience;
  email: string;
  payload: DeliveryPayload;
  attempts: number;
};

type Db = typeof db;

export function createReportDeliveries(deps: {
  db: Db;
  send: (delivery: ClaimedDelivery) => Promise<void>;
}) {
  async function claim(now: Date): Promise<ClaimedDelivery[]> {
    const d = reportDeliveries;
    const due = and(
      eq(d.status, 'pending'),
      or(isNull(d.nextAttemptAt), lte(d.nextAttemptAt, now))
    );
    // Attempts exhausted and the last never reported back: it died.
    await deps.db
      .update(d)
      .set({
        status: 'failed',
        errorMessage: sql`coalesce(${d.errorMessage}, ${GAVE_UP})`
      })
      .where(and(due, gte(d.attempts, MAX_ATTEMPTS)));

    const next = deps.db
      .select({ id: d.id })
      .from(d)
      .where(and(due, lt(d.attempts, MAX_ATTEMPTS)))
      .orderBy(asc(d.dateCreated))
      .limit(BATCH)
      .for('update', { skipLocked: true });
    const rows = await deps.db
      .update(d)
      .set({
        attempts: sql`${d.attempts} + 1`,
        nextAttemptAt: new Date(now.getTime() + LEASE_MS)
      })
      .where(inArray(d.id, next))
      .returning({
        id: d.id,
        audience: d.audience,
        email: d.email,
        payload: d.payload,
        attempts: d.attempts
      });
    return rows.map((r) => ({
      ...r,
      audience: r.audience as DeliveryAudience,
      payload: r.payload as DeliveryPayload
    }));
  }

  async function markSent(delivery: ClaimedDelivery, now: Date) {
    await deps.db
      .update(reportDeliveries)
      .set({ status: 'sent', dateSent: now, errorMessage: null })
      .where(eq(reportDeliveries.id, delivery.id));
  }

  async function markFailed(
    delivery: ClaimedDelivery,
    err: unknown,
    now: Date
  ) {
    const message = err instanceof Error ? err.message : String(err);
    const last = delivery.attempts >= MAX_ATTEMPTS;
    await deps.db
      .update(reportDeliveries)
      .set(
        last
          ? { status: 'failed', errorMessage: message }
          : {
              errorMessage: message,
              nextAttemptAt: new Date(
                now.getTime() + RETRY_DELAYS_MS[delivery.attempts - 1]
              )
            }
      )
      .where(eq(reportDeliveries.id, delivery.id));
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
      for (const delivery of batch) {
        try {
          await deps.send(delivery);
          await markSent(delivery, now());
          counts.sent++;
        } catch (err) {
          logger.warn('Report email failed', {
            deliveryId: delivery.id,
            attempt: delivery.attempts,
            err
          });
          if (await markFailed(delivery, err, now())) {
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

export const { sendDue: sendDueReportEmails } = createReportDeliveries({
  db,
  send: sendReportDelivery
});

// Never two at once. Returns a stop function.
export function startReportEmails(): () => void {
  let running = false;
  const timer = setInterval(async () => {
    if (running) {
      return;
    }
    running = true;
    try {
      const counts = await sendDueReportEmails();
      if (counts.sent + counts.failed + counts.retrying > 0) {
        logger.info('Report emails', counts);
      }
    } catch (err) {
      logger.error('Sending report emails failed', { err });
    } finally {
      running = false;
    }
  }, SEND_EVERY_MS);
  timer.unref();
  return () => clearInterval(timer);
}
