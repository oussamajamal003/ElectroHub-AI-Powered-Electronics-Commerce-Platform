import { beforeEach, describe, expect, it, vi } from 'vitest';
import { prisma } from '../../lib/prisma.js';
import { AuthService } from '../auth.service.js';
import { otpService, OtpVerificationError } from '../otp.service.js';
import { emailService } from '../email.service.js';

vi.mock('../../lib/prisma.js', () => ({
  prisma: {
    user: { findUnique: vi.fn(), findFirst: vi.fn(), create: vi.fn() },
    adminInvitation: { findFirst: vi.fn() },
    role: { findUnique: vi.fn() },
    pendingRegistration: {
      upsert: vi.fn(),
      findUnique: vi.fn(),
      update: vi.fn(),
      updateMany: vi.fn(),
    },
    otpChallenge: { findFirst: vi.fn(), findUnique: vi.fn() },
    securityEvent: { create: vi.fn() },
    refreshToken: { create: vi.fn() },
    $transaction: vi.fn(),
    $queryRaw: vi.fn(),
  },
}));

vi.mock('../email.service.js', () => ({
  emailService: { sendAccountVerificationOtp: vi.fn() },
}));

describe('Pending registration lifecycle', () => {
  let authService: AuthService;

  beforeEach(() => {
    vi.clearAllMocks();
    authService = new AuthService();
  });

  it('signup sends an OTP and creates a PendingRegistration without creating a User', async () => {
    vi.mocked(prisma.user.findUnique).mockResolvedValue(null);
    vi.mocked(prisma.user.findFirst).mockResolvedValue(null);
    vi.mocked(prisma.adminInvitation.findFirst).mockResolvedValue(null);
    vi.mocked(prisma.pendingRegistration.upsert).mockResolvedValue({
      id: 'pending-1',
      email: 'newuser@example.com',
      passwordHash: 'hashed',
      firstName: 'Ada',
      lastName: 'Lovelace',
      codeHash: 'code-hash',
      expiresAt: new Date(Date.now() + 60_000),
      attempts: 0,
      maxAttempts: 5,
      resendCount: 0,
      lastSentAt: new Date(),
      consumedAt: null,
      lockedAt: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    vi.mocked(emailService.sendAccountVerificationOtp).mockResolvedValue(true);

    const res = await authService.registerCustomer('NewUser@Example.com', 'StrongPass123!', 'Ada', 'Lovelace');

    expect(res.requiresVerification).toBe(true);
    expect(res.email).toBe('newuser@example.com');
    expect(prisma.pendingRegistration.upsert).toHaveBeenCalledTimes(1);
    expect(prisma.user.create).not.toHaveBeenCalled();
    expect(emailService.sendAccountVerificationOtp).toHaveBeenCalledWith('newuser@example.com', expect.stringMatching(/^\d{6}$/));
  });

  it('rejects incorrect OTP without creating a User', async () => {
    const codeHash = (otpService as unknown as { hashCode(c: string): string }).hashCode('123456');
    vi.mocked(prisma.pendingRegistration.findUnique).mockResolvedValue({
      id: 'pending-1',
      email: 'newuser@example.com',
      passwordHash: 'hashed',
      firstName: 'Ada',
      lastName: 'Lovelace',
      codeHash,
      expiresAt: new Date(Date.now() + 60_000),
      attempts: 0,
      maxAttempts: 5,
      resendCount: 0,
      lastSentAt: new Date(),
      consumedAt: null,
      lockedAt: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    vi.mocked(prisma.pendingRegistration.updateMany).mockResolvedValue({ count: 1 });

    await expect(authService.verifyRegistrationOtp('newuser@example.com', '000000')).rejects.toMatchObject({
      code: 'OTP_INCORRECT',
    });
    expect(prisma.user.create).not.toHaveBeenCalled();
  });

  it('rejects expired OTP without creating a User', async () => {
    const codeHash = (otpService as unknown as { hashCode(c: string): string }).hashCode('123456');
    vi.mocked(prisma.pendingRegistration.findUnique).mockResolvedValue({
      id: 'pending-1',
      email: 'newuser@example.com',
      passwordHash: 'hashed',
      firstName: 'Ada',
      lastName: 'Lovelace',
      codeHash,
      expiresAt: new Date(Date.now() - 1_000),
      attempts: 0,
      maxAttempts: 5,
      resendCount: 0,
      lastSentAt: new Date(Date.now() - 120_000),
      consumedAt: null,
      lockedAt: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    await expect(authService.verifyRegistrationOtp('newuser@example.com', '123456')).rejects.toMatchObject({
      code: 'OTP_EXPIRED',
    });
    expect(prisma.user.create).not.toHaveBeenCalled();
  });

  it('rejects reused (consumed) OTP without creating another User', async () => {
    const codeHash = (otpService as unknown as { hashCode(c: string): string }).hashCode('123456');
    vi.mocked(prisma.pendingRegistration.findUnique).mockResolvedValue({
      id: 'pending-1',
      email: 'newuser@example.com',
      passwordHash: 'hashed',
      firstName: 'Ada',
      lastName: 'Lovelace',
      codeHash,
      expiresAt: new Date(Date.now() + 60_000),
      attempts: 0,
      maxAttempts: 5,
      resendCount: 0,
      lastSentAt: new Date(),
      consumedAt: new Date(),
      lockedAt: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    await expect(authService.verifyRegistrationOtp('newuser@example.com', '123456')).rejects.toMatchObject({
      code: 'OTP_CONSUMED',
    });
    expect(prisma.user.create).not.toHaveBeenCalled();
  });

  it('prevents concurrent verification from creating duplicate Users when updateMany count is 0', async () => {
    const codeHash = (otpService as unknown as { hashCode(c: string): string }).hashCode('123456');
    vi.mocked(prisma.pendingRegistration.findUnique).mockResolvedValue({
      id: 'pending-1',
      email: 'newuser@example.com',
      passwordHash: 'hashed',
      firstName: 'Ada',
      lastName: 'Lovelace',
      codeHash,
      expiresAt: new Date(Date.now() + 60_000),
      attempts: 0,
      maxAttempts: 5,
      resendCount: 0,
      lastSentAt: new Date(),
      consumedAt: null,
      lockedAt: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    vi.mocked(prisma.$transaction).mockImplementation(async (cb) => {
      const tx = {
        pendingRegistration: { updateMany: vi.fn().mockResolvedValue({ count: 0 }) },
        user: { findUnique: vi.fn(), create: vi.fn() },
        role: { findUnique: vi.fn() },
        securityEvent: { create: vi.fn() },
      };
      return cb(tx as never);
    });
    vi.mocked(prisma.user.findUnique).mockResolvedValue(null);

    await expect(authService.verifyRegistrationOtp('newuser@example.com', '123456')).rejects.toBeInstanceOf(OtpVerificationError);
    expect(prisma.user.create).not.toHaveBeenCalled();
  });
});
