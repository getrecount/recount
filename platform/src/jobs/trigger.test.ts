import { beforeEach, describe, expect, test, vi } from 'vitest';

import { createJobTrigger, JOBS_CHANNEL, schedulerKind } from './trigger';

const lambdaSend = vi.hoisted(() => vi.fn(async () => ({})));
vi.mock('@aws-sdk/client-lambda', () => ({
  LambdaClient: class {
    send = lambdaSend;
  },
  InvokeCommand: class {
    constructor(readonly input: unknown) {}
  }
}));

const targets = {
  reports: { functionName: 'recount-report-generate' },
  'reports-exports': {
    functionName: 'recount-report-generate',
    payload: { lane: 'exports' }
  }
};

const db = { query: vi.fn(async () => ({ rows: [] })) };

beforeEach(() => {
  vi.clearAllMocks();
});

describe('schedulerKind', () => {
  test('is SCHEDULER, or lambda only when there is one to invoke', () => {
    expect(schedulerKind(targets, {})).toBe('lambda');
    expect(schedulerKind({}, {})).toBe('worker');
    expect(schedulerKind(targets, { SCHEDULER: 'worker' })).toBe('worker');
  });
});

describe('createJobTrigger', () => {
  test('invokes the Lambda, with its payload, without waiting', async () => {
    const trigger = createJobTrigger({ db, lambdaTargets: targets }, {});

    await trigger.trigger('reports');
    await trigger.trigger('reports-exports');

    const inputs = lambdaSend.mock.calls.map(
      (call) =>
        (call as unknown as [{ input: Record<string, unknown> }])[0].input
    );
    expect(inputs[0]).toEqual({
      FunctionName: 'recount-report-generate',
      InvocationType: 'Event'
    });
    expect(JSON.parse(String(inputs[1].Payload))).toEqual({ lane: 'exports' });
    expect(db.query).not.toHaveBeenCalled();
  });

  test('leaves a job without a Lambda to its schedule', async () => {
    const trigger = createJobTrigger({ db, lambdaTargets: targets }, {});
    await trigger.trigger('purge');
    expect(lambdaSend).not.toHaveBeenCalled();
  });

  test("notifies the worker when it's the scheduler", async () => {
    const trigger = createJobTrigger({ db, lambdaTargets: {} }, {});

    await trigger.trigger('reports');

    expect(db.query).toHaveBeenCalledWith('select pg_notify($1, $2)', [
      JOBS_CHANNEL,
      'reports'
    ]);
    expect(lambdaSend).not.toHaveBeenCalled();
  });
});
