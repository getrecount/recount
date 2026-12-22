import { InvokeCommand, LambdaClient } from '@aws-sdk/client-lambda';

import { choice, setting, type Env } from '../env';
import type { Queryable } from '../postgres/types';

// Where scheduled jobs run, by SCHEDULER:
//
//   lambda   Lambdas on EventBridge schedules. A nudge invokes the Lambda.
//   worker   The worker process. A nudge is a Postgres notification.
//
// Defaults to lambda when there's a Lambda to invoke, else worker.
export const SCHEDULERS = ['lambda', 'worker'] as const;
export type SchedulerKind = (typeof SCHEDULERS)[number];

// The payload is the job's name.
export const JOBS_CHANNEL = 'recount_jobs';

// Runs a job now rather than at its next scheduled time. Fire and forget: a
// busy job may drop it, and its schedule comes round anyway.
export interface JobTrigger {
  trigger(job: string): Promise<void>;
}

export type LambdaTargets = Record<
  string,
  { functionName: string; payload?: unknown }
>;

export function schedulerKind(
  lambdaTargets: LambdaTargets,
  env: Env = process.env
): SchedulerKind {
  const inferred = Object.keys(lambdaTargets).length > 0 ? 'lambda' : 'worker';
  return choice(env, 'SCHEDULER', SCHEDULERS, inferred);
}

export function createJobTrigger(
  { db, lambdaTargets }: { db: Queryable; lambdaTargets: LambdaTargets },
  env: Env = process.env
): JobTrigger {
  return schedulerKind(lambdaTargets, env) === 'lambda'
    ? lambdaTrigger(lambdaTargets, env)
    : notifyTrigger(db);
}

function lambdaTrigger(targets: LambdaTargets, env: Env): JobTrigger {
  const lambda = new LambdaClient({ region: setting(env, 'AWS_REGION') });
  return {
    async trigger(job) {
      const target = targets[job];
      // Nothing to invoke: its schedule runs it.
      if (!target) {
        return;
      }
      await lambda.send(
        new InvokeCommand({
          FunctionName: target.functionName,
          InvocationType: 'Event',
          ...(target.payload !== undefined && {
            Payload: Buffer.from(JSON.stringify(target.payload))
          })
        })
      );
    }
  };
}

function notifyTrigger(db: Queryable): JobTrigger {
  return {
    async trigger(job) {
      await db.query('select pg_notify($1, $2)', [JOBS_CHANNEL, job]);
    }
  };
}
