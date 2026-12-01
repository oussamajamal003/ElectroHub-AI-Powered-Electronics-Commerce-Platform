import { enqueueCustomerWelcome } from '../services/commerce-email.producer.js';
import { prisma } from '../lib/prisma.js';
import { GoogleIdentity } from '../providers/google.provider.js';
import { logger } from '../utils/logger.js';

export class GoogleRepository {
  findIdentity(sub: string) {
    return prisma.oAuthAccount.findUnique({ where: { provider_providerAccountId: { provider: 'GOOGLE', providerAccountId: sub } }, include: { user: { include: { role: true } } } });
  }

  findUser(email: string) {
    return prisma.user.findFirst({ where: { OR: [{ email }, { pendingEmail: email }] }, include: { role: true } });
  }

  async createCustomer(identity: GoogleIdentity, correlationId?: string) {
    const user = await prisma.$transaction(async transaction => {
      const role = await transaction.role.upsert({ where: { name: 'CUSTOMER' }, create: { name: 'CUSTOMER' }, update: {} });
      return transaction.user.create({
        data: {
          email: identity.email, passwordHash: null, firstName: identity.firstName, lastName: identity.lastName,
          emailVerifiedAt: new Date(), roleId: role.id,
          oauthAccounts: { create: { provider: 'GOOGLE', providerAccountId: identity.sub, providerEmail: identity.email } },
          securityEvents: { create: { type: 'GOOGLE_CONNECTED' } },
        }, include: { role: true },
      });
    }, { timeout: 15000 });

    // Welcome mail is optional. Keep it outside the account transaction so an
    // outbox/configuration failure cannot roll back a valid Google customer.
    try {
      await enqueueCustomerWelcome(prisma, user.id, user.emailVerifiedAt!);
    } catch (error) {
      const rawCode = typeof error === 'object' && error !== null && 'code' in error ? error.code : undefined;
      logger.warn('Optional customer welcome email enqueue failed', {
        operation: 'auth.google.welcome_enqueue.failed', correlationId, stage: 'welcome_enqueue', outcome: 'failed',
        errorCode: typeof rawCode === 'string' && /^[A-Z0-9_]{1,80}$/.test(rawCode) ? rawCode : 'UNCLASSIFIED',
      });
    }
    return user;
  }

  connect(userId: string, identity: GoogleIdentity, passwordHash: string) {
    return prisma.$transaction(async transaction => {
      const eligible = await transaction.user.findFirst({
        where: { id: userId, email: identity.email, passwordHash, isActive: true, emailVerifiedAt: { not: null }, role: { name: 'CUSTOMER' } },
      });
      if (!eligible) return false;
      await transaction.oAuthAccount.create({ data: { userId, provider: 'GOOGLE', providerAccountId: identity.sub, providerEmail: identity.email } });
      await transaction.securityEvent.create({ data: { userId, type: 'GOOGLE_CONNECTED' } });
      return true;
    }, { timeout: 15000 });
  }

  recordLogin(userId: string) {
    return prisma.securityEvent.create({ data: { userId, type: 'LOGIN_SUCCESS' } });
  }
}
