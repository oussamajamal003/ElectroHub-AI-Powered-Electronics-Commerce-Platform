import { afterEach, describe, expect, it, vi } from 'vitest';
import { startCustomerPushRecoveryRunner } from './customer-push-runner.js';

describe('customer push recovery runner', () => {
  afterEach(() => vi.useRealTimers());

  it('polls the durable dispatcher without overlapping batches', async () => {
    vi.useFakeTimers();
    let finish!: () => void;
    const runBatch = vi.fn()
      .mockImplementationOnce(() => new Promise<{ claimed: number }>(resolve => { finish = () => resolve({ claimed: 0 }); }))
      .mockResolvedValue({ claimed: 0 });
    const stop = startCustomerPushRecoveryRunner({ runBatch, intervalMs: 1000 });

    await vi.advanceTimersByTimeAsync(5000);
    expect(runBatch).toHaveBeenCalledTimes(1);
    finish();
    await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(1000);
    expect(runBatch).toHaveBeenCalledTimes(2);
    await stop();
  });

  it('retries failures with backoff and waits for an active batch on shutdown', async () => {
    vi.useFakeTimers();
    const report = vi.fn();
    let finish!: () => void;
    const runBatch = vi.fn().mockRejectedValueOnce(new Error('temporary database failure'))
      .mockImplementation(() => new Promise<{ claimed: number }>(resolve => { finish = () => resolve({ claimed: 0 }); }));
    const stop = startCustomerPushRecoveryRunner({ runBatch, report });

    await vi.advanceTimersByTimeAsync(0);
    expect(report).toHaveBeenCalledWith('warn', 'customer_push.recovery_failed', {
      errorName: 'Error', consecutiveFailures: 1,
    });
    await vi.advanceTimersByTimeAsync(4999);
    expect(runBatch).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(runBatch).toHaveBeenCalledTimes(2);
    const stopped = stop();
    let finished = false;
    void stopped.then(() => { finished = true; });
    await Promise.resolve();
    expect(finished).toBe(false);
    finish();
    await stopped;
    expect(finished).toBe(true);
  });
});
