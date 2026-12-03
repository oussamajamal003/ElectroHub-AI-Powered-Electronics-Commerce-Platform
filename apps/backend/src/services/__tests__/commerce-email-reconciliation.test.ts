import { describe, expect, it, vi } from 'vitest';
import type { PrismaClient } from '@prisma/client';
import { findBrevoDeliveredEmailEvidence, reconcileDeliveredUncertainEmail } from '../commerce-email-reconciliation.js';

const startedAt = new Date('2026-12-03T22:51:54.430Z');
const messageId = '<202612032251.18159042693@smtp-relay.mailin.fr>';
const events = [
  { event: 'requests', date: '2026-12-04T00:51:58.288+02:00', messageId, email: 'hidden@example.test', tag: 'order_confirmed' },
  { event: 'delivered', date: '2026-12-04T00:51:59.000+02:00', messageId, email: 'hidden@example.test', tag: 'order_confirmed' },
];

describe('uncertain email delivery reconciliation', () => {
  it('requires one matching provider request and delivery event inside the attempt window', () => {
    expect(findBrevoDeliveredEmailEvidence({ events, recipient: 'hidden@example.test', type: 'ORDER_CONFIRMED', attemptStartedAt: startedAt }))
      .toEqual({ providerMessageId: messageId, requestedAt: new Date('2026-12-03T22:51:58.288Z'), deliveredAt: new Date('2026-12-03T22:51:59Z') });
    expect(findBrevoDeliveredEmailEvidence({ events, recipient: 'other@example.test', type: 'ORDER_CONFIRMED', attemptStartedAt: startedAt })).toBeNull();
    expect(findBrevoDeliveredEmailEvidence({ events: [...events, { ...events[1]!, event: 'hardBounces' }], recipient: 'hidden@example.test', type: 'ORDER_CONFIRMED', attemptStartedAt: startedAt })).toBeNull();
    expect(findBrevoDeliveredEmailEvidence({ events: [...events, { ...events[0]!, messageId: '<another-message>' }, { ...events[1]!, messageId: '<another-message>' }],
      recipient: 'hidden@example.test', type: 'ORDER_CONFIRMED', attemptStartedAt: startedAt })).toBeNull();
  });

  it('updates only a matching expired uncertain outbox row and leaves the append-only attempt journal untouched', async () => {
    const tx = {
      $queryRaw: vi.fn().mockResolvedValueOnce([{ state: 'UNCERTAIN', providerMessageId: null, acceptedAt: null, leaseToken: null,
        leaseUntil: null, attemptCount: 1, deliveryState: 'UNKNOWN' }])
        .mockResolvedValueOnce([{ id: 'attempt-1', attemptNumber: 1, outcome: 'UNCERTAIN', startedAt, providerMessageId: null }])
        .mockResolvedValueOnce([{ exists: false }]),
      $executeRaw: vi.fn().mockResolvedValue(1),
    };
    const db = { $transaction: vi.fn(async (run: (client: typeof tx) => Promise<unknown>) => run(tx)) };
    const result = await reconcileDeliveredUncertainEmail(db as unknown as PrismaClient, '2e663176-40f4-4060-938b-9249ec54d2f5',
      { providerMessageId: messageId, requestedAt: new Date('2026-12-03T22:51:58.288Z'), deliveredAt: new Date('2026-12-03T22:51:59Z') });

    expect(result).toBe('RECONCILED');
    expect(tx.$queryRaw).toHaveBeenCalledTimes(3);
    expect(tx.$executeRaw).toHaveBeenCalledTimes(1);
    expect(tx.$executeRaw.mock.calls[0]![0].sql).toContain('"dispatchState" = \'ACCEPTED\'');
  });

  it('refuses to reconcile any outbox state other than uncertain', async () => {
    const tx = { $queryRaw: vi.fn().mockResolvedValueOnce([{ state: 'READY', providerMessageId: null, acceptedAt: null, leaseToken: null,
      leaseUntil: null, attemptCount: 0, deliveryState: 'UNKNOWN' }]), $executeRaw: vi.fn() };
    const db = { $transaction: vi.fn(async (run: (client: typeof tx) => Promise<unknown>) => run(tx)) };
    await expect(reconcileDeliveredUncertainEmail(db as unknown as PrismaClient, '2e663176-40f4-4060-938b-9249ec54d2f5',
      { providerMessageId: messageId, requestedAt: new Date('2026-12-03T22:51:58.288Z'), deliveredAt: new Date('2026-12-03T22:51:59Z') }))
      .rejects.toThrow('EMAIL_RECONCILIATION_OUTBOX_STATE_CONFLICT');
    expect(tx.$executeRaw).not.toHaveBeenCalled();
  });
});
