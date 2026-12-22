import {
  createJobTrigger,
  type JobTrigger,
  type LambdaTargets
} from 'platform/jobs';
import type { Lane } from 'reports';

export const REPORT_JOBS: Record<Lane, string> = {
  summaries: 'reports',
  exports: 'report-exports'
};

// With REPORT_WORKER_FUNCTION set, both lanes are that one Lambda (exports
// invoked with { lane: 'exports' }). Otherwise worker.ts runs them.
const functionName = process.env.REPORT_WORKER_FUNCTION;
export const reportWorkerLambdas: LambdaTargets = functionName
  ? {
      [REPORT_JOBS.summaries]: { functionName },
      [REPORT_JOBS.exports]: { functionName, payload: { lane: 'exports' } }
    }
  : {};

// Lazy, so importing this connects to nothing.
let trigger: Promise<JobTrigger> | undefined;

export function getReportWorkerTrigger(): Promise<JobTrigger> {
  trigger ??= import('./database').then(({ pool }) =>
    createJobTrigger({ db: pool, lambdaTargets: reportWorkerLambdas })
  );
  return trigger;
}

// Fire and forget: if the lane is already running, it picks the report up.
export async function nudgeReportWorker(
  lane: Lane = 'summaries'
): Promise<void> {
  const trigger = await getReportWorkerTrigger();
  await trigger.trigger(REPORT_JOBS[lane]);
}
