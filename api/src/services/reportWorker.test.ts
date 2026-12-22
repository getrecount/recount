// The job trigger is stubbed.

import { afterEach, describe, expect, test, vi } from 'vitest';

const trigger = vi.hoisted(() => vi.fn(async () => {}));
const createJobTrigger = vi.hoisted(() => vi.fn(() => ({ trigger })));
vi.mock('platform/jobs', () => ({ createJobTrigger }));
vi.mock('./database', () => ({ pool: { query: vi.fn() } }));

async function load(functionName?: string) {
  vi.resetModules();
  vi.stubEnv('REPORT_WORKER_FUNCTION', functionName ?? '');
  return import('./reportWorker');
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

describe('nudgeReportWorker', () => {
  test('runs the lane as its job', async () => {
    const { nudgeReportWorker } = await load();

    await nudgeReportWorker();
    await nudgeReportWorker('exports');

    expect(trigger.mock.calls).toEqual([['reports'], ['report-exports']]);
    // One trigger, made at the first nudge.
    expect(createJobTrigger).toHaveBeenCalledOnce();
  });

  test("invokes the report Lambda for both lanes, exports with its lane, where there's one", async () => {
    const { reportWorkerLambdas } = await load('recount-report-generate');

    expect(reportWorkerLambdas).toEqual({
      reports: { functionName: 'recount-report-generate' },
      'report-exports': {
        functionName: 'recount-report-generate',
        payload: { lane: 'exports' }
      }
    });
  });

  test("leaves the jobs to the worker where there's no Lambda", async () => {
    const { nudgeReportWorker } = await load();
    await nudgeReportWorker();
    expect(createJobTrigger).toHaveBeenCalledWith({
      db: expect.anything(),
      lambdaTargets: {}
    });
  });
});
