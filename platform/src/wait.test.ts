import { describe, expect, test } from 'vitest';

import { timerWakeup } from './wait';

describe('timerWakeup', () => {
  test('waits out the timeout, or until aborted', async () => {
    expect(await timerWakeup.wait('purge', 1)).toBe('timeout');

    const controller = new AbortController();
    const waiting = timerWakeup.wait('purge', 60_000, controller.signal);
    controller.abort();
    expect(await waiting).toBe('aborted');
    expect(await timerWakeup.wait('purge', 60_000, controller.signal)).toBe(
      'aborted'
    );
  });
});
