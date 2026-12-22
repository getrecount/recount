export type WaitResult = 'notified' | 'timeout' | 'aborted';

// Between rounds of work: a timeout, a nudge for the key, or the worker
// stopping.
export type Wakeup = {
  wait(
    key: string,
    timeoutMs: number,
    signal?: AbortSignal
  ): Promise<WaitResult>;
};

export const timerWakeup: Wakeup = {
  wait(_key, timeoutMs, signal) {
    if (signal?.aborted) {
      return Promise.resolve('aborted');
    }
    return new Promise((resolve) => {
      const onAbort = () => {
        clearTimeout(timer);
        resolve('aborted');
      };
      const timer = setTimeout(() => {
        signal?.removeEventListener('abort', onAbort);
        resolve('timeout');
      }, timeoutMs);
      signal?.addEventListener('abort', onAbort, { once: true });
    });
  }
};
