import { describe, expect, test, vi } from 'vitest';

import type { PoolLike } from '../postgres/types';
import type { WaitResult, Wakeup } from '../wait';
import { runJobs, type Job } from './runner';

function pool(locked = true): PoolLike {
  return {
    async connect() {
      return {
        async query<T>(text: string) {
          return {
            rows: (text.includes('pg_try_advisory_lock')
              ? [{ locked }]
              : []) as T[]
          };
        },
        release() {}
      };
    }
  };
}

// Answers the waits in order, then aborts the run.
function scripted(results: WaitResult[], controller: AbortController) {
  const waits: { key: string; timeoutMs: number }[] = [];
  const wakeup: Wakeup = {
    async wait(key, timeoutMs) {
      waits.push({ key, timeoutMs });
      const result = results.shift();
      if (!result) {
        controller.abort();
        return 'aborted';
      }
      return result;
    }
  };
  return { wakeup, waits };
}

const log = { info: vi.fn(), error: vi.fn() };

function job(overrides: Partial<Job> = {}): Job {
  return {
    name: 'purge',
    schedule: { every: 60_000 },
    budgetMs: 5 * 60_000,
    run: vi.fn(async () => {}),
    ...overrides
  };
}

describe('runJobs', () => {
  test('runs a job at its time and when nudged, until stopped', async () => {
    const controller = new AbortController();
    const { wakeup, waits } = scripted(['timeout', 'notified'], controller);
    const purge = job();

    await runJobs([purge], {
      pool: pool(),
      wakeup,
      signal: controller.signal,
      log
    });

    expect(purge.run).toHaveBeenCalledTimes(2);
    expect(waits.map((w) => w.key)).toEqual(['purge', 'purge', 'purge']);
    expect(waits[0].timeoutMs).toBeGreaterThan(59_000);
  });

  test('gives each run its budget', async () => {
    const controller = new AbortController();
    const { wakeup } = scripted(['timeout'], controller);
    let remaining = 0;
    const summarise = job({
      budgetMs: 15 * 60_000,
      run: async ({ remainingMs }) => {
        remaining = remainingMs();
      }
    });

    await runJobs([summarise], {
      pool: pool(),
      wakeup,
      signal: controller.signal,
      log
    });

    expect(remaining).toBeGreaterThan(15 * 60_000 - 1000);
    expect(remaining).toBeLessThanOrEqual(15 * 60_000);
  });

  test('leaves a run no budget once the worker is stopping', async () => {
    const controller = new AbortController();
    const { wakeup } = scripted(['timeout'], controller);
    const remaining: number[] = [];
    const summarise = job({
      run: async ({ remainingMs }) => {
        remaining.push(remainingMs());
        controller.abort();
        remaining.push(remainingMs());
      }
    });

    await runJobs([summarise], {
      pool: pool(),
      wakeup,
      signal: controller.signal,
      log
    });

    expect(remaining[0]).toBeGreaterThan(0);
    expect(remaining[1]).toBe(0);
  });

  test("skips a run another worker holds the job's lock for", async () => {
    const controller = new AbortController();
    const { wakeup } = scripted(['timeout'], controller);
    const purge = job();

    await runJobs([purge], {
      pool: pool(false),
      wakeup,
      signal: controller.signal,
      log
    });

    expect(purge.run).not.toHaveBeenCalled();
    expect(log.info).toHaveBeenCalledWith(
      'Job purge is running in another worker; skipped'
    );
  });

  test("runs a job that isn't exclusive without the lock", async () => {
    const controller = new AbortController();
    const { wakeup } = scripted(['timeout'], controller);
    const reports = job({ name: 'reports', exclusive: false });

    await runJobs([reports], {
      pool: pool(false),
      wakeup,
      signal: controller.signal,
      log
    });

    expect(reports.run).toHaveBeenCalledOnce();
  });

  test('logs a failed run and carries on', async () => {
    const controller = new AbortController();
    const { wakeup } = scripted(['timeout', 'timeout'], controller);
    const err = new Error('S3 down');
    const purge = job({
      run: vi.fn().mockRejectedValueOnce(err).mockResolvedValueOnce(undefined)
    });

    await runJobs([purge], {
      pool: pool(),
      wakeup,
      signal: controller.signal,
      log
    });

    expect(purge.run).toHaveBeenCalledTimes(2);
    expect(log.error).toHaveBeenCalledWith('Job purge failed', { err });
  });
});
