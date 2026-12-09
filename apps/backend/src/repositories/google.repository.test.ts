import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  prisma: { $transaction: vi.fn() },
  enqueueCustomerWelcome: vi.fn(),
  warn: vi.fn(),
}));

vi.mock('../lib/prisma.js', () => ({ prisma: mocks.prisma }));
vi.mock('../services/commerce-email.producer.js', () => ({ enqueueCustomerWelcome: mocks.enqueueCustomerWelcome }));
vi.mock('../utils/logger.js', () => ({ logger: { warn: mocks.warn } }));

import { GoogleRepository } from './google.repository.js';

describe('GoogleRepository.createCustomer', () => {
  beforeEach(() => vi.clearAllMocks());

  it('keeps account creation successful when optional welcome enqueue fails', async () => {
    const emailVerifiedAt = new Date('2026-12-01T00:00:00.000Z');
    const user = { id: 'customer-id', emailVerifiedAt, role: { name: 'CUSTOMER' } };
    const transaction = {
      role: { upsert: vi.fn().mockResolvedValue({ id: 'customer-role-id' }) },
      user: { create: vi.fn().mockResolvedValue(user) },
    };
    mocks.prisma.$transaction.mockImplementation(async (run: (tx: typeof transaction) => Promise<typeof user>) => run(transaction));
    mocks.enqueueCustomerWelcome.mockRejectedValue(new Error('private database detail'));
    const correlationId = '37b75b0f-81d4-48ac-9f48-c314d074fc50';

    const result = await new GoogleRepository().createCustomer({
      sub: 'private-subject', email: 'private@example.invalid', firstName: 'Private', lastName: 'Customer',
    }, correlationId);

    expect(result).toBe(user);
    expect(mocks.prisma.$transaction).toHaveBeenCalledOnce();
    expect(mocks.enqueueCustomerWelcome).toHaveBeenCalledWith(mocks.prisma, user.id, emailVerifiedAt);
    expect(mocks.warn).toHaveBeenCalledWith('Optional customer welcome email enqueue failed', expect.objectContaining({
      operation: 'auth.google.welcome_enqueue.failed', correlationId, stage: 'welcome_enqueue', outcome: 'failed', errorCode: 'UNCLASSIFIED',
    }));
    expect(JSON.stringify(mocks.warn.mock.calls)).not.toContain('private database detail');
    expect(JSON.stringify(mocks.warn.mock.calls)).not.toContain(user.id);
  });
});
