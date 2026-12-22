// Environment purges: an owner or admin requests one, confirms with an
// emailed code, and every trace received in the environment up to then is
// deleted in the background. Claimed with SKIP LOCKED and leased, so a task
// that dies mid-purge leaves it for another.
//
// The code works like the sign-in code (six digits, ten minutes, five guesses,
// requester only). Purges are irreversible, so confirming requires email
// access as well as a session.

import { createHash, randomInt, randomUUID } from 'node:crypto';
import {
  and,
  asc,
  desc,
  eq,
  gt,
  gte,
  inArray,
  isNotNull,
  isNull,
  lt,
  lte,
  notInArray,
  or,
  sql
} from 'drizzle-orm';
import {
  countEnvironmentTraces,
  EnvironmentPurgeError,
  environmentPurges,
  purgeableEnvironments,
  runEnvironmentPurge
} from 'db';

import ApiError from '@/ApiError';
import { sameHash } from '@/utils/sameHash';
import db, { isUniqueViolation } from './database';
import logger from './logger';
import { sendEnvironmentPurgeCodeEmail } from './email';

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

export const CODE_TTL_MS = 10 * MINUTE;
export const MAX_ATTEMPTS = 5;
// Enough to fix a mistyped environment, too few to guess with.
const CODES_PER_TEN_MINUTES = 3;
const CODES_PER_DAY = 10;

// Per-run budget. The lease outlasts the run, with room for the steps that
// finish after it, so a purge is never worked on twice at once.
export const RUN_BUDGET_MS = 2 * MINUTE;
export const LEASE_MS = 5 * MINUTE;
const RETRY_AFTER_MS = MINUTE;
const TICK_MS = 15_000;

type Db = typeof db;

const sha256 = (value: string) =>
  createHash('sha256').update(value).digest('hex');
// Salted with the purge id.
const hashCode = (purgeId: string, code: string) =>
  sha256(`${purgeId}:${code}`);

export type EnvironmentPurgeSummary = {
  id: string;
  environment: string;
  requestedByEmail: string;
  dateConfirmed: Date;
  dateCompleted: Date | null;
  tracesDeleted: number;
  recordsDeleted: number;
};

const summaryColumns = {
  id: environmentPurges.id,
  environment: environmentPurges.environment,
  requestedByEmail: environmentPurges.requestedByEmail,
  dateConfirmed: environmentPurges.dateConfirmed,
  dateCompleted: environmentPurges.dateCompleted,
  tracesDeleted: environmentPurges.tracesDeleted,
  recordsDeleted: environmentPurges.recordsDeleted
};

const running = and(
  isNotNull(environmentPurges.dateConfirmed),
  isNull(environmentPurges.dateCompleted)
);

export type PurgeRequester = { id: string; email: string };
export type PurgeProject = {
  id: string;
  name: string;
  teamName: string;
};

export function createEnvironmentPurges(deps: {
  db: Db;
  sendCode: typeof sendEnvironmentPurgeCodeEmail;
  run: typeof runEnvironmentPurge;
}) {
  async function overview(projectId: string) {
    const [environments, purges] = await Promise.all([
      purgeableEnvironments(deps.db, projectId),
      deps.db
        .select(summaryColumns)
        .from(environmentPurges)
        .where(
          and(
            eq(environmentPurges.project, projectId),
            isNotNull(environmentPurges.dateConfirmed)
          )
        )
        .orderBy(desc(environmentPurges.dateConfirmed))
        .limit(50)
    ]);
    return {
      environments,
      purges: purges as EnvironmentPurgeSummary[]
    };
  }

  async function preview(projectId: string, environment: string) {
    return countEnvironmentTraces(deps.db, projectId, environment);
  }

  // Returns the purge's id, which must come back with the code.
  async function requestPurge(
    input: {
      project: PurgeProject;
      environment: string;
      requester: PurgeRequester;
    },
    now: Date = new Date()
  ): Promise<{ id: string; email: string; dateCodeExpires: Date }> {
    const { project, environment, requester } = input;
    const environments = await purgeableEnvironments(deps.db, project.id);
    if (!environments.includes(environment)) {
      throw new ApiError(
        'NotFound',
        `This project has no environment called ${environment}`
      );
    }
    await assertNotRunning(project.id, environment);

    const code = randomInt(0, 1_000_000).toString().padStart(6, '0');
    const dateCodeExpires = new Date(now.getTime() + CODE_TTL_MS);
    const id = await deps.db.transaction(async (tx) => {
      // Serialised per requester so the outstanding-code count holds.
      await tx.execute(
        sql`select pg_advisory_xact_lock(hashtext(${`purge:${requester.id}`}))`
      );
      const [out] = await tx
        .select({
          today: sql<number>`count(*)::int`.mapWith(Number),
          lately: sql<number>`count(*) filter (where ${gte(
            environmentPurges.dateCreated,
            new Date(now.getTime() - 10 * MINUTE)
          )})::int`.mapWith(Number)
        })
        .from(environmentPurges)
        .where(
          and(
            eq(environmentPurges.requestedBy, requester.id),
            gte(environmentPurges.dateCreated, new Date(now.getTime() - DAY))
          )
        );
      if (out.lately >= CODES_PER_TEN_MINUTES || out.today >= CODES_PER_DAY) {
        throw new ApiError(
          'TooManyRequests',
          'Too many purge codes requested. Try again later.'
        );
      }
      const purgeId = randomUUID();
      await tx.insert(environmentPurges).values({
        id: purgeId,
        project: project.id,
        environment,
        requestedBy: requester.id,
        requestedByEmail: requester.email,
        codeHash: hashCode(purgeId, code),
        dateCreated: now,
        dateCodeExpires
      });
      return purgeId;
    });

    try {
      await deps.sendCode({
        email: requester.email,
        code,
        environment,
        projectName: project.name,
        teamName: project.teamName
      });
    } catch (err) {
      await deps.db
        .delete(environmentPurges)
        .where(eq(environmentPurges.id, id));
      throw err;
    }
    return { id, email: requester.email, dateCodeExpires };
  }

  // Covers every trace received in the environment up to confirmation.
  async function confirmPurge(
    input: {
      projectId: string;
      purgeId: string;
      requesterId: string;
      code: string;
    },
    now: Date = new Date()
  ): Promise<EnvironmentPurgeSummary> {
    const p = environmentPurges;
    const live = and(
      eq(p.id, input.purgeId),
      eq(p.project, input.projectId),
      eq(p.requestedBy, input.requesterId),
      isNull(p.dateConfirmed),
      gt(p.dateCodeExpires, now)
    );
    // Counted before checking, in one statement, so concurrent guesses can't
    // share an attempt.
    const [attempt] = await deps.db
      .update(p)
      .set({ codeAttempts: sql`${p.codeAttempts} + 1` })
      .where(and(live, lt(p.codeAttempts, MAX_ATTEMPTS)))
      .returning({ id: p.id, codeHash: p.codeHash });
    if (!attempt) {
      throw new ApiError(
        'BadRequest',
        'That code has expired. Request a new one.'
      );
    }
    if (!sameHash(attempt.codeHash, hashCode(attempt.id, input.code))) {
      throw new ApiError(
        'BadRequest',
        "That code isn't right. Check it and try again."
      );
    }

    try {
      // Single use: the first request wins.
      const [confirmed] = await deps.db
        .update(p)
        .set({ dateConfirmed: now })
        .where(live)
        .returning(summaryColumns);
      if (!confirmed) {
        throw new ApiError(
          'BadRequest',
          'That code has expired. Request a new one.'
        );
      }
      return confirmed as EnvironmentPurgeSummary;
    } catch (err) {
      if (isUniqueViolation(err)) {
        throw alreadyRunning();
      }
      throw err;
    }
  }

  async function assertNotRunning(projectId: string, environment: string) {
    const [found] = await deps.db
      .select({ id: environmentPurges.id })
      .from(environmentPurges)
      .where(
        and(
          eq(environmentPurges.project, projectId),
          eq(environmentPurges.environment, environment),
          running
        )
      )
      .limit(1);
    if (found) {
      throw alreadyRunning();
    }
  }

  // `skip` is purges this task has already had a turn at.
  async function claim(now: Date, skip: string[]) {
    const p = environmentPurges;
    const next = deps.db
      .select({ id: p.id })
      .from(p)
      .where(
        and(
          running,
          or(isNull(p.leaseUntil), lte(p.leaseUntil, now)),
          skip.length > 0 ? notInArray(p.id, skip) : undefined
        )
      )
      .orderBy(asc(p.dateConfirmed))
      .limit(1)
      .for('update', { skipLocked: true });
    const [claimed] = await deps.db
      .update(p)
      .set({ leaseUntil: new Date(now.getTime() + LEASE_MS) })
      .where(inArray(p.id, next))
      .returning({
        id: p.id,
        project: p.project,
        environment: p.environment,
        dateConfirmed: p.dateConfirmed
      });
    return claimed;
  }

  // Each purge gets up to RUN_BUDGET_MS per turn; unfinished ones wait for the
  // next tick so none monopolises a task. Returns how many finished.
  async function runDue(now: () => Date = () => new Date()): Promise<number> {
    const p = environmentPurges;
    const had: string[] = [];
    let finished = 0;
    for (;;) {
      const purge = await claim(now(), had);
      if (!purge) {
        return finished;
      }
      had.push(purge.id);
      try {
        const progress = await deps.run(
          deps.db,
          {
            project: purge.project,
            environment: purge.environment,
            cutoff: purge.dateConfirmed!
          },
          // Real clock, which the purge checks against.
          new Date(Date.now() + RUN_BUDGET_MS)
        );
        await deps.db
          .update(p)
          .set({
            tracesDeleted: sql`${p.tracesDeleted} + ${progress.traces}`,
            recordsDeleted: sql`${p.recordsDeleted} + ${progress.records}`,
            lastError: null,
            leaseUntil: null,
            dateCompleted: progress.done ? now() : null
          })
          .where(eq(p.id, purge.id));
        if (progress.done) {
          finished++;
          logger.info('Environment purged', {
            purgeId: purge.id,
            projectId: purge.project
          });
        }
      } catch (err) {
        logger.error('Environment purge failed; it will be retried', {
          purgeId: purge.id,
          err
        });
        // Partial deletions are still gone.
        const progress =
          err instanceof EnvironmentPurgeError ? err.progress : null;
        await deps.db
          .update(p)
          .set({
            tracesDeleted: sql`${p.tracesDeleted} + ${progress?.traces ?? 0}`,
            recordsDeleted: sql`${p.recordsDeleted} + ${progress?.records ?? 0}`,
            lastError: err instanceof Error ? err.message : String(err),
            leaseUntil: new Date(now().getTime() + RETRY_AFTER_MS)
          })
          .where(eq(p.id, purge.id));
      }
    }
  }

  // Unused codes that no longer count toward limits. Returns how many.
  async function sweepUnconfirmed(now: Date = new Date()): Promise<number> {
    const swept = await deps.db
      .delete(environmentPurges)
      .where(
        and(
          isNull(environmentPurges.dateConfirmed),
          lt(environmentPurges.dateCreated, new Date(now.getTime() - DAY))
        )
      )
      .returning({ id: environmentPurges.id });
    return swept.length;
  }

  return {
    overview,
    preview,
    requestPurge,
    confirmPurge,
    runDue,
    sweepUnconfirmed
  };
}

function alreadyRunning() {
  return new ApiError(
    'Conflict',
    'This environment is already being purged. Wait for that to finish.'
  );
}

export const environmentPurgesService = createEnvironmentPurges({
  db,
  sendCode: sendEnvironmentPurgeCodeEmail,
  run: runEnvironmentPurge
});

// A tick arriving while one is running is skipped.
let working = false;
async function work() {
  if (working) {
    return;
  }
  working = true;
  try {
    await environmentPurgesService.runDue();
    await environmentPurgesService.sweepUnconfirmed();
  } catch (err) {
    logger.error('Running environment purges failed', { err });
  } finally {
    working = false;
  }
}

export function kickEnvironmentPurges(): void {
  void work();
}

export function startEnvironmentPurges(): () => void {
  const timer = setInterval(() => void work(), TICK_MS);
  timer.unref();
  return () => clearInterval(timer);
}
