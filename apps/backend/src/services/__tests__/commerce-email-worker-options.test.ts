import { describe, expect, it } from 'vitest';
import { parseCommerceEmailWorkerOptions } from '../commerce-email-worker-options.js';

const firstOrder = 'e842cf03-c6a0-4b39-b026-9584322fe7f7';
const secondOrder = '4e0a667c-ba38-4b53-870b-59e1f6eb3515';

describe('commerce email worker one-shot scope', () => {
  it('accepts a deduplicated order scope only for a bounded email-only pass', () => {
    expect(parseCommerceEmailWorkerOptions(['--once', '--email-only', `--order-ids=${firstOrder},${secondOrder},${firstOrder}`]))
      .toEqual({ once: true, emailOnly: true, orderIds: [firstOrder, secondOrder] });
  });

  it('rejects an order scope without one-shot and email-only guards', () => {
    expect(() => parseCommerceEmailWorkerOptions([`--order-ids=${firstOrder}`])).toThrow(/requires both --once and --email-only/);
    expect(() => parseCommerceEmailWorkerOptions(['--once', `--order-ids=${firstOrder}`])).toThrow(/requires both --once and --email-only/);
    expect(() => parseCommerceEmailWorkerOptions(['--email-only', `--order-ids=${firstOrder}`])).toThrow(/requires both --once and --email-only/);
  });

  it('rejects malformed, empty, oversized, or repeated scope arguments', () => {
    expect(() => parseCommerceEmailWorkerOptions(['--once', '--email-only', '--order-ids='])).toThrow(/scope is invalid/);
    expect(() => parseCommerceEmailWorkerOptions(['--once', '--email-only', '--order-ids=not-an-order'])).toThrow(/scope is invalid/);
    expect(() => parseCommerceEmailWorkerOptions(['--once', '--email-only', `--order-ids=${firstOrder}`, `--order-ids=${secondOrder}`]))
      .toThrow(/accepts one --order-ids argument/);
  });
});
