import { logSafely } from './utils/logger.js';

const INTERVAL_MS = 5_000;
const RETRY_MS = 5_000;
const MAX_RETRY_MS = 60_000;

type RunnerDependencies = {
  runBatch: () => Promise<{ claimed: number }>;
  report?: (level: 'info' | 'warn', event: string, fields: Record<string, unknown>) => void;
  intervalMs?: number;
};

/** Reuses the durable, lease-fenced push outbox without requiring a separately billed Render worker. */
export function startCustomerPushRecoveryRunner(deps: RunnerDependencies) {
  let stopped = false;
  let inFlight: Promise<void> | null = null;
  let timer: NodeJS.Timeout | null = null;
  let failures = 0;
  const report = deps.report ?? ((level, event, fields) => logSafely(level, 'Customer push recovery', { event, ...fields }));
  const schedule = (delay: number) => {
    if (stopped) return;
    timer = setTimeout(() => { void run(); }, delay);
    timer.unref();
  };
  const run = () => {
    if (stopped || inFlight) return inFlight;
    inFlight = (async () => {
      try {
        const result = await deps.runBatch();
        failures = 0;
        if (result.claimed) report('info', 'customer_push.recovery_completed', { claimed: result.claimed });
      } catch (error) {
        failures++;
        report('warn', 'customer_push.recovery_failed', {
          errorName: error instanceof Error ? error.name : 'Unknown',
          consecutiveFailures: failures,
        });
      }
    })().finally(() => {
      inFlight = null;
      const delay = failures
        ? Math.min(MAX_RETRY_MS, RETRY_MS * 2 ** Math.min(failures - 1, 4))
        : (deps.intervalMs ?? INTERVAL_MS);
      schedule(delay);
    });
    return inFlight;
  };
  void run();
  return async () => {
    stopped = true;
    if (timer) clearTimeout(timer);
    await inFlight;
  };
}
