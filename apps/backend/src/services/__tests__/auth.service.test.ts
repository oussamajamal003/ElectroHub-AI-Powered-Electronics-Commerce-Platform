process.env.OTP_HASH_SECRET = 'unit-test-secret';
import crypto from 'crypto';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { AuthService } from '../auth.service.js';
import { adminMfaService } from '../admin-mfa.service.js';
import { prisma } from '../../lib/prisma.js';
import { hashPassword } from '../../utils/hash.js';
import { User, RefreshToken } from '@prisma/client';

// Task 05.2: ADMIN logins are delegated to the MFA service (covered by its own suites); here we only assert the hand-off.
vi.mock('../admin-mfa.service.js', () => ({
  adminMfaService: { startLogin: vi.fn().mockResolvedValue({ requiresMfa: true, mfaToken: 'restricted-transaction-token', enrollmentRequired: false,
    expiresAt: new Date(), factors: { totp: true, passkey: false, recoveryCode: true } }) },
}));

// Mock the prisma client
vi.mock('../../lib/prisma.js', () => ({
  prisma: {
    user: {
      findUnique: vi.fn(),
      findFirst: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
    },
    oAuthAccount: {
      findFirst: vi.fn().mockResolvedValue(null),
    },
    role: {
      findUnique: vi.fn(),
      create: vi.fn(),
    },
    adminInvitation: { findFirst: vi.fn() },
    refreshToken: {
      create: vi.fn(),
      findFirst: vi.fn(),
      findUnique: vi.fn(),
      updateMany: vi.fn(),
    },
    passwordResetToken: {
      upsert: vi.fn(),
      findFirst: vi.fn(),
      deleteMany: vi.fn(),
    },
    otpChallenge: {
      updateMany: vi.fn(),
      create: vi.fn(),
      findFirst: vi.fn(),
      update: vi.fn(),
    },
    pendingRegistration: {
      upsert: vi.fn().mockResolvedValue({
        id: 'pending-1',
        email: 'test@example.com',
        passwordHash: 'hashedpassword',
        firstName: 'John',
        lastName: 'Doe',
        otpHash: 'otphash',
        expiresAt: new Date(Date.now() + 600000),
        attempts: 0,
        maxAttempts: 5,
        lastSentAt: new Date(),
        resendCount: 0,
      }),
      findUnique: vi.fn(),
      update: vi.fn(),
      deleteMany: vi.fn(),
    },
    emailDelivery: {
      create: vi.fn().mockResolvedValue({ id: 'delivery-1', status: 'PENDING' }),
      update: vi.fn().mockResolvedValue({ id: 'delivery-1', status: 'FAILED' }),
    },
    securityEvent: {
      create: vi.fn(),
    },
    adminSession: {
      updateMany: vi.fn().mockResolvedValue({ count: 0 }),
      findFirst: vi.fn().mockResolvedValue(null),
    },
    customerPushSubscription: { updateMany: vi.fn().mockResolvedValue({ count: 0 }) },
    $executeRaw: vi.fn().mockResolvedValue(1),
    $queryRaw: vi.fn().mockResolvedValue([]),
    $transaction: vi.fn((callback) => callback(prisma)),
  },
}));

describe('AuthService', () => {
  let authService: AuthService;

  beforeEach(() => {
    vi.resetAllMocks();
    vi.mocked(adminMfaService.startLogin).mockResolvedValue({
      requiresMfa: true, mfaToken: 'restricted-transaction-token', enrollmentRequired: false, expiresAt: new Date(),
      factors: { totp: true, passkey: false, recoveryCode: true },
    });
    vi.mocked(prisma.oAuthAccount.findFirst).mockResolvedValue(null);
    vi.mocked(prisma.pendingRegistration.upsert).mockResolvedValue({
      id: 'pending-1', email: 'test@example.com', passwordHash: 'hashedpassword', firstName: 'John', lastName: 'Doe',
      otpHash: 'otphash', expiresAt: new Date(Date.now() + 600000), attempts: 0, maxAttempts: 5, lastSentAt: new Date(), resendCount: 0,
    } as never);
    vi.mocked(prisma.emailDelivery.create).mockResolvedValue({ id: 'delivery-1', status: 'PENDING' } as never);
    vi.mocked(prisma.emailDelivery.update).mockResolvedValue({ id: 'delivery-1', status: 'FAILED' } as never);
    vi.mocked(prisma.adminSession.updateMany).mockResolvedValue({ count: 0 });
    vi.mocked(prisma.adminSession.findFirst).mockResolvedValue(null);
    vi.mocked(prisma.customerPushSubscription.updateMany).mockResolvedValue({ count: 0 });
    vi.mocked(prisma.$executeRaw).mockResolvedValue(1);
    vi.mocked(prisma.$queryRaw).mockResolvedValue([]);
    vi.mocked(prisma.$transaction).mockImplementation(async callback => (callback as (tx: typeof prisma) => Promise<unknown>)(prisma));
    authService = new AuthService();
  });

  describe('registerCustomer', () => {
    it('should register a new customer successfully', async () => {
      vi.mocked(prisma.user.findFirst).mockResolvedValueOnce(null).mockResolvedValueOnce(null);
      vi.mocked(prisma.adminInvitation.findFirst).mockResolvedValueOnce(null);
      vi.mocked(prisma.role.findUnique).mockResolvedValueOnce({ id: 'role-1', name: 'CUSTOMER', description: '', createdAt: new Date(), updatedAt: new Date() });
      
      const mockUser = {
        id: '11111111-1111-4111-8111-111111111111',
        email: 'test@example.com',
        firstName: 'John',
        lastName: 'Doe',
        passwordHash: 'hashedpassword',
        roleId: 'role-1',
        isActive: true,
        createdAt: new Date(),
        updatedAt: new Date(),
      };
      
      vi.mocked(prisma.user.create).mockResolvedValueOnce(mockUser as unknown as User);
      vi.mocked(prisma.refreshToken.create).mockResolvedValueOnce({
        id: 'token-1',
        userId: '11111111-1111-4111-8111-111111111111',
        tokenHash: 'tokenhash',
        expiresAt: new Date(),
        revoked: false,
        createdAt: new Date(),
        updatedAt: new Date(),
      } as unknown as RefreshToken);

      const result = await authService.registerCustomer('test@example.com', 'password123', 'John', 'Doe');

      expect(result.requiresVerification).toBe(true);
      expect(result.email).toBe('test@example.com');
      expect(result.message).toMatch(/verify/i);
      expect(prisma.user.create).not.toHaveBeenCalled();
      expect(prisma.pendingRegistration.upsert).toHaveBeenCalledTimes(1);
    });

    it('rejects an existing customer or administrator with the same role-neutral registration conflict', async () => {
      vi.mocked(prisma.user.findFirst).mockResolvedValueOnce({ id: 'existing-user' } as never).mockResolvedValueOnce(null);
      vi.mocked(prisma.adminInvitation.findFirst).mockResolvedValueOnce(null);
      await expect(authService.registerCustomer(' Test@Example.com ', 'password123', 'John', 'Doe'))
        .rejects.toMatchObject({ statusCode: 409, code: 'EMAIL_ALREADY_REGISTERED', message: 'An account with this email already exists. Please sign in or use the password recovery option.' });
      expect(prisma.user.findFirst).toHaveBeenCalledWith({ where: { email: { equals: 'test@example.com', mode: 'insensitive' } }, select: { id: true } });
      expect(prisma.pendingRegistration.upsert).not.toHaveBeenCalled();
    });

    it('rejects pending administrator invitations without exposing invitation state', async () => {
      vi.mocked(prisma.user.findFirst).mockResolvedValueOnce(null).mockResolvedValueOnce(null);
      vi.mocked(prisma.adminInvitation.findFirst).mockResolvedValueOnce({ id: 'pending-invitation' } as never);
      await expect(authService.registerCustomer('INVITED@example.com', 'password123', 'John', 'Doe'))
        .rejects.toMatchObject({ code: 'EMAIL_ALREADY_REGISTERED' });
      expect(prisma.pendingRegistration.upsert).not.toHaveBeenCalled();
    });

    it('does not block a new customer email when no account or active invitation matches', async () => {
      vi.mocked(prisma.user.findFirst).mockResolvedValueOnce(null).mockResolvedValueOnce(null);
      vi.mocked(prisma.adminInvitation.findFirst).mockResolvedValueOnce(null);
      const result = await authService.registerCustomer(' New@Example.com ', 'password123', 'John', 'Doe');
      expect(result.requiresVerification).toBe(true);
      expect(prisma.pendingRegistration.upsert).toHaveBeenCalledWith(expect.objectContaining({ where: { email: 'new@example.com' } }));
    });
  });

  describe('login', () => {
    it('should login successfully and return tokens', async () => {
      const passwordPlain = 'password123';
      const passwordHashed = await hashPassword(passwordPlain);
      
      vi.mocked(prisma.user.findUnique).mockResolvedValueOnce({
        id: '11111111-1111-4111-8111-111111111111',
        email: 'test@example.com',
        firstName: 'John',
        lastName: 'Doe',
        passwordHash: passwordHashed,
        roleId: 'role-1',
        isActive: true,
        emailVerifiedAt: new Date(),
        createdAt: new Date(),
        updatedAt: new Date(),
        role: { id: 'role-1', name: 'CUSTOMER', description: '', createdAt: new Date(), updatedAt: new Date() }
      } as unknown as User);

      // Account re-read under the lifecycle lock when the session is issued
      vi.mocked(prisma.user.findUnique).mockResolvedValueOnce({ passwordHash: passwordHashed, isActive: true, roleId: 'role-1', emailVerifiedAt: new Date() } as unknown as User);
      vi.mocked(prisma.refreshToken.create).mockResolvedValueOnce({} as unknown as RefreshToken);

      const result = await authService.login('test@example.com', passwordPlain);
      if (!('accessToken' in result)) throw new Error('Expected success');

      expect(result.accessToken).toBeDefined();
      expect(result.refreshToken).toBeDefined();
      expect(result.user?.email).toBe('test@example.com');
      expect(prisma.refreshToken.create).toHaveBeenCalledTimes(1);
    });

    it('should refuse to issue a session when the account changed after the password was verified', async () => {
      const passwordHashed = await hashPassword('password123');
      const account = {
        id: '11111111-1111-4111-8111-111111111111',
        email: 'test@example.com',
        firstName: 'John',
        lastName: 'Doe',
        passwordHash: passwordHashed,
        roleId: 'role-1',
        isActive: true,
        emailVerifiedAt: new Date(),
        role: { id: 'role-1', name: 'CUSTOMER', description: '' },
      };
      vi.mocked(prisma.user.findUnique).mockResolvedValueOnce(account as unknown as User);
      // Under the lock the password hash differs: a password change committed in between
      vi.mocked(prisma.user.findUnique).mockResolvedValueOnce({ ...account, passwordHash: 'changed-hash' } as unknown as User);

      await expect(authService.login('test@example.com', 'password123')).rejects.toThrow('Invalid credentials');

      expect(prisma.refreshToken.create).not.toHaveBeenCalled();
      expect(vi.mocked(prisma.$executeRaw).mock.invocationCallOrder[0])
        .toBeLessThan(vi.mocked(prisma.user.findUnique).mock.invocationCallOrder[1]);
    });

    it('should throw on invalid password', async () => {
      const passwordHashed = await hashPassword('password123');
      
      vi.mocked(prisma.user.findUnique).mockResolvedValueOnce({
        id: '11111111-1111-4111-8111-111111111111',
        email: 'test@example.com',
        firstName: 'John',
        lastName: 'Doe',
        passwordHash: passwordHashed,
        roleId: 'role-1',
        isActive: true,
        createdAt: new Date(),
        updatedAt: new Date(),
        role: { id: 'role-1', name: 'CUSTOMER', description: '', createdAt: new Date(), updatedAt: new Date() }
      } as unknown as User);

      await expect(authService.login('test@example.com', 'wrongpassword')).rejects.toThrow('Invalid credentials');
    });

    it('should throw on unknown email', async () => {
      vi.mocked(prisma.user.findUnique).mockResolvedValueOnce(null);

      await expect(authService.login('unknown@electrohub.com', 'password123')).rejects.toThrow('Invalid credentials');
    });

    it('returns only a restricted MFA transaction for a valid ADMIN password (no tokens, no session)', async () => {
      const passwordPlain = 'admin123!';
      const passwordHashed = await hashPassword(passwordPlain);
      
      vi.mocked(prisma.user.findUnique).mockResolvedValueOnce({
        id: '44444444-4444-4444-8444-444444444444',
        email: 'admin@electrohub.com',
        firstName: 'Admin',
        lastName: 'ElectroHub',
        passwordHash: passwordHashed,
        roleId: 'role-admin',
        isActive: true,
        emailVerifiedAt: new Date(),
        createdAt: new Date(),
        updatedAt: new Date(),
        role: { id: 'role-admin', name: 'ADMIN', description: '', createdAt: new Date(), updatedAt: new Date() }
      } as unknown as User);

      const result = await authService.login('admin@electrohub.com', passwordPlain);

      expect(result).toMatchObject({ requiresMfa: true, mfaToken: 'restricted-transaction-token' });
      expect('accessToken' in result).toBe(false);
      expect('refreshToken' in result).toBe(false);
      expect(prisma.refreshToken.create).not.toHaveBeenCalled();
    });

    it('registration unconditionally assigns CUSTOMER role server-side', async () => {
      vi.mocked(prisma.user.findUnique).mockResolvedValueOnce(null);
      vi.mocked(prisma.role.findUnique).mockResolvedValueOnce({ 
        id: 'role-cust', 
        name: 'CUSTOMER', 
        description: '', 
        createdAt: new Date(), 
        updatedAt: new Date() 
      });
      
      const mockUser = {
        id: '33333333-3333-4333-8333-333333333333',
        email: 'hacker@example.com',
        firstName: 'Hacker',
        lastName: 'User',
        passwordHash: 'hashedpassword',
        roleId: 'role-cust',
        isActive: true,
        createdAt: new Date(),
        updatedAt: new Date(),
      };
      
      vi.mocked(prisma.user.create).mockResolvedValueOnce(mockUser as unknown as User);
      vi.mocked(prisma.refreshToken.create).mockResolvedValueOnce({} as unknown as RefreshToken);

      await authService.registerCustomer('hacker@example.com', 'password123', 'Hacker', 'User');

      expect(prisma.user.create).not.toHaveBeenCalled();
      expect(prisma.pendingRegistration.upsert).toHaveBeenCalledTimes(1);
    });
  });

  describe('refreshSession', () => {
    const rawToken = 'customer.valid-test-refresh-token';
    const mockUser = {
      id: '11111111-1111-4111-8111-111111111111',
      email: 'test@example.com',
      firstName: 'John',
      lastName: 'Doe',
      passwordHash: 'hashed',
      roleId: 'role-1',
      isActive: true,
      emailVerifiedAt: new Date(),
      createdAt: new Date(),
      updatedAt: new Date(),
      role: { id: 'role-1', name: 'CUSTOMER', description: '', createdAt: new Date(), updatedAt: new Date() },
    };

    const FAMILY_ID = '22222222-2222-4222-8222-222222222222';
    const sha = (value: string) => crypto.createHash('sha256').update(value).digest('hex');
    const activeRow = (overrides: Record<string, unknown> = {}) => ({
      id: 'tok-1',
      userId: mockUser.id,
      tokenHash: 'hash-1',
      expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
      isRevoked: false,
      familyId: FAMILY_ID,
      replacedByTokenHash: null,
      createdAt: new Date(),
      updatedAt: new Date(),
      ...overrides,
    }) as unknown as RefreshToken;

    it('should rotate a valid refresh token successfully and keep the successor in the same family', async () => {
      vi.mocked(prisma.refreshToken.findUnique).mockResolvedValueOnce(activeRow());
      vi.mocked(prisma.user.findUnique).mockResolvedValueOnce(mockUser as unknown as User);
      // Eligibility read inside the rotation transaction
      vi.mocked(prisma.refreshToken.findFirst).mockResolvedValueOnce({ id: 'tok-1', familyId: FAMILY_ID } as unknown as RefreshToken);
      vi.mocked(prisma.refreshToken.updateMany).mockResolvedValueOnce({ count: 1 });
      vi.mocked(prisma.refreshToken.create).mockResolvedValueOnce({ id: 'tok-2' } as unknown as RefreshToken);

      const result = await authService.refreshSession(rawToken, 'customer');

      expect(result.accessToken).toBeDefined();
      expect(result.refreshToken).toBeDefined();
      expect(result.userId).toBe(mockUser.id);
      // The identity /api/auth/me would return comes back with the rotation (no separate round trip for a restoring client)
      expect(result.user).toMatchObject({ id: mockUser.id, email: mockUser.email, role: expect.any(String) });
      expect(result).not.toHaveProperty('user.passwordHash');
      const newHash = sha(result.refreshToken!);
      // Old token is revoked and linked to its successor in a single conditional update
      expect(prisma.refreshToken.updateMany).toHaveBeenCalledWith({
        where: { id: 'tok-1', isRevoked: false, expiresAt: { gt: expect.any(Date) } },
        data: { isRevoked: true, replacedByTokenHash: newHash },
      });
      expect(prisma.refreshToken.create).toHaveBeenCalledTimes(1);
      expect(prisma.refreshToken.create).toHaveBeenCalledWith({
        data: { userId: mockUser.id, tokenHash: newHash, expiresAt: expect.any(Date), familyId: FAMILY_ID },
      });
    });

    it('still completes the rotation and omits the identity when the identity read fails', async () => {
      vi.mocked(prisma.refreshToken.findUnique).mockResolvedValueOnce(activeRow());
      vi.mocked(prisma.user.findUnique).mockResolvedValueOnce(mockUser as unknown as User);
      vi.mocked(prisma.refreshToken.findFirst).mockResolvedValueOnce({ id: 'tok-1', familyId: FAMILY_ID } as unknown as RefreshToken);
      vi.mocked(prisma.refreshToken.updateMany).mockResolvedValueOnce({ count: 1 });
      vi.mocked(prisma.refreshToken.create).mockResolvedValueOnce({ id: 'tok-2' } as unknown as RefreshToken);
      vi.mocked(prisma.oAuthAccount.findFirst).mockRejectedValueOnce(new Error('transient'));
      try {
        const result = await authService.refreshSession(rawToken, 'customer');
        expect(result.accessToken).toBeDefined();
        expect(result.refreshToken).toBeDefined();
        expect(result.user).toBeNull();
      } finally { vi.mocked(prisma.oAuthAccount.findFirst).mockResolvedValue(null); }
    });

    it('should reject an expired refresh token with 401 AppError', async () => {
      vi.mocked(prisma.refreshToken.findUnique).mockResolvedValueOnce({
        id: 'tok-expired',
        userId: mockUser.id,
        tokenHash: 'hash-expired',
        expiresAt: new Date(Date.now() - 3600 * 1000), // 1 hour ago
        isRevoked: false,
        createdAt: new Date(),
        updatedAt: new Date(),
      } as unknown as RefreshToken);

      await expect(authService.refreshSession(rawToken, 'customer')).rejects.toMatchObject({
        statusCode: 401,
        code: 'EXPIRED_REFRESH_TOKEN',
      });
    });

    it('should reject an unknown refresh token with 401 AppError', async () => {
      vi.mocked(prisma.refreshToken.findUnique).mockResolvedValueOnce(null);

      await expect(authService.refreshSession('customer.unknown-token', 'customer')).rejects.toMatchObject({
        statusCode: 401,
        code: 'INVALID_REFRESH_TOKEN',
      });
    });

    it('should reject an inactive user with 401 AppError', async () => {
      vi.mocked(prisma.refreshToken.findUnique).mockResolvedValueOnce({
        id: 'tok-1',
        userId: mockUser.id,
        tokenHash: 'hash-1',
        expiresAt: new Date(Date.now() + 3600 * 1000),
        isRevoked: false,
        createdAt: new Date(),
        updatedAt: new Date(),
      } as unknown as RefreshToken);

      vi.mocked(prisma.user.findUnique).mockResolvedValueOnce({
        ...mockUser,
        isActive: false,
      } as unknown as User);

      await expect(authService.refreshSession(rawToken, 'customer')).rejects.toMatchObject({
        statusCode: 401,
        code: 'USER_INACTIVE',
      });
    });

    describe('superseded refresh tokens never authenticate on their own (R3)', () => {
      type Repository = {
        findRefreshTokenByHash: (hash: string) => Promise<unknown>; hasActiveFamilyToken: (hash: string) => Promise<boolean>;
        revokeRefreshTokenFamily: (hash: string) => Promise<string | undefined>; revokeAllUserRefreshTokens: (userId: string) => Promise<void>;
        rotateRefreshToken: (...args: unknown[]) => Promise<boolean>; findUserById: (id: string) => Promise<unknown>;
      };
      const repository = () => (authService as unknown as { repository: Repository }).repository;
      const row = (overrides: Record<string, unknown>) => ({ id: 'tok-old', userId: mockUser.id, tokenHash: 'h', expiresAt: new Date(Date.now() + 3_600_000), isRevoked: true,
        replacedByTokenHash: 'successor-hash', updatedAt: new Date(Date.now() - 3_000), ...overrides });
      const arrange = (stored: unknown, { familyAlive = true } = {}) => {
        const repo = repository();
        vi.spyOn(repo, 'findRefreshTokenByHash').mockResolvedValue(stored);
        vi.spyOn(repo, 'hasActiveFamilyToken').mockResolvedValue(familyAlive);
        const revokeFamily = vi.spyOn(repo, 'revokeRefreshTokenFamily').mockResolvedValue(undefined);
        const revokeAll = vi.spyOn(repo, 'revokeAllUserRefreshTokens').mockResolvedValue();
        const findUser = vi.spyOn(repo, 'findUserById').mockResolvedValue(mockUser);
        const rotate = vi.spyOn(repo, 'rotateRefreshToken').mockResolvedValue(true);
        return { revokeFamily, revokeAll, findUser, rotate };
      };

      it('genuine concurrency: a token rotated seconds ago gets NO token and NO revocation, only a retry signal (409)', async () => {
        const spies = arrange(row({ updatedAt: new Date(Date.now() - 2_000) }));
        await expect(authService.refreshSession(rawToken, 'customer')).rejects.toMatchObject({ statusCode: 409, code: 'REFRESH_ROTATION_IN_PROGRESS' });
        expect(spies.revokeFamily).not.toHaveBeenCalled(); expect(spies.revokeAll).not.toHaveBeenCalled();
        expect(spies.findUser).not.toHaveBeenCalled(); expect(spies.rotate).not.toHaveBeenCalled(); // no access token minted, no successor created
      });

      it('immediate stolen-token replay never authenticates: the superseded token yields no access token on its own', async () => {
        const spies = arrange(row({ updatedAt: new Date(Date.now() - 500) }));
        const outcome = await authService.refreshSession(rawToken, 'customer').then(value => ({ value }), error => ({ error }));
        expect('value' in outcome).toBe(false);
        expect(spies.findUser).not.toHaveBeenCalled();
      });

      it('delayed replay (outside the window) revokes only that session family, never every session of the user', async () => {
        const spies = arrange(row({ updatedAt: new Date(Date.now() - 30_000) }));
        await expect(authService.refreshSession(rawToken, 'customer')).rejects.toMatchObject({ statusCode: 401, code: 'REFRESH_TOKEN_REUSED' });
        expect(spies.revokeFamily).toHaveBeenCalledTimes(1); expect(spies.revokeAll).not.toHaveBeenCalled();
        expect(spies.findUser).not.toHaveBeenCalled();
      });

      it('a revoked token with no rotation pointer inside the window is reuse, not concurrency', async () => {
        const spies = arrange(row({ replacedByTokenHash: null, updatedAt: new Date(Date.now() - 1_000) }));
        await expect(authService.refreshSession(rawToken, 'customer')).rejects.toMatchObject({ statusCode: 401, code: 'REFRESH_TOKEN_REUSED' });
        expect(spies.revokeFamily).toHaveBeenCalledTimes(1);
      });

      it('inside the window but with the session family already dead is reuse (401), never a retry signal', async () => {
        const spies = arrange(row({}), { familyAlive: false });
        await expect(authService.refreshSession(rawToken, 'customer')).rejects.toMatchObject({ statusCode: 401, code: 'REFRESH_TOKEN_REUSED' });
        expect(spies.revokeFamily).toHaveBeenCalledTimes(1);
      });

      it('a token revoked by logout or password change (expiry in the past) is rejected as expired without reuse revocation', async () => {
        const spies = arrange(row({ expiresAt: new Date(0), replacedByTokenHash: null }));
        await expect(authService.refreshSession(rawToken, 'customer')).rejects.toMatchObject({ statusCode: 401, code: 'EXPIRED_REFRESH_TOKEN' });
        expect(spies.revokeFamily).not.toHaveBeenCalled(); expect(spies.revokeAll).not.toHaveBeenCalled();
      });

      it('losing the atomic rotation race returns 409 while the family is alive and issues no token and no second successor', async () => {
        const spies = arrange(row({ isRevoked: false, replacedByTokenHash: null }));
        spies.rotate.mockResolvedValueOnce(false);
        await expect(authService.refreshSession(rawToken, 'customer')).rejects.toMatchObject({ statusCode: 409, code: 'REFRESH_ROTATION_IN_PROGRESS' });
        expect(spies.rotate).toHaveBeenCalledTimes(1);
      });

      it('losing the atomic rotation race after the family died is a plain 401', async () => {
        const spies = arrange(row({ isRevoked: false, replacedByTokenHash: null }), { familyAlive: false });
        spies.rotate.mockResolvedValueOnce(false);
        await expect(authService.refreshSession(rawToken, 'customer')).rejects.toMatchObject({ statusCode: 401, code: 'SESSION_REVOKED' });
      });

      it('a normally active token still rotates exactly once and returns both tokens', async () => {
        const spies = arrange(row({ isRevoked: false, replacedByTokenHash: null }));
        const result = await authService.refreshSession(rawToken, 'customer');
        expect(result.accessToken).toBeTruthy(); expect(result.refreshToken).toMatch(/^customer.[0-9a-f]{128}$/);
        expect(spies.rotate).toHaveBeenCalledTimes(1);
      });
    });

    it('should revoke the whole session family and expire it on logout, under the user lifecycle lock', async () => {
      vi.mocked(prisma.refreshToken.findUnique)
        .mockResolvedValueOnce({ userId: mockUser.id } as unknown as RefreshToken)
        .mockResolvedValueOnce({ familyId: FAMILY_ID } as unknown as RefreshToken);
      vi.mocked(prisma.refreshToken.updateMany).mockResolvedValueOnce({ count: 3 });

      await authService.logout('customer.raw-logout-token', 'customer');

      expect(prisma.refreshToken.updateMany).toHaveBeenCalledWith({
        where: { userId: mockUser.id, familyId: FAMILY_ID },
        data: { isRevoked: true, expiresAt: new Date(0) },
      });
      expect(vi.mocked(prisma.$executeRaw).mock.invocationCallOrder[0])
        .toBeLessThan(vi.mocked(prisma.refreshToken.updateMany).mock.invocationCallOrder[0]);
    });

    it('should do nothing on logout with an unknown token', async () => {
      vi.mocked(prisma.refreshToken.findUnique).mockResolvedValueOnce(null);

      await authService.logout('customer.unknown-logout-token', 'customer');

      expect(prisma.$transaction).not.toHaveBeenCalled();
      expect(prisma.refreshToken.updateMany).not.toHaveBeenCalled();
    });

    it('should propagate a PostgreSQL failure during logout so the caller can observe it', async () => {
      vi.mocked(prisma.refreshToken.findUnique)
        .mockResolvedValueOnce({ userId: mockUser.id } as unknown as RefreshToken)
        .mockResolvedValueOnce({ familyId: FAMILY_ID } as unknown as RefreshToken);
      vi.mocked(prisma.refreshToken.updateMany).mockRejectedValueOnce(new Error('PostgreSQL connection dropped'));

      await expect(authService.logout('customer.failing-db-token', 'customer')).rejects.toThrow('PostgreSQL connection dropped');
    });

    it('should invalidate all user sessions with expired timestamps on password change', async () => {
      const validHash = await hashPassword('password123');
      vi.mocked(prisma.user.findUnique)
        .mockResolvedValueOnce({ ...mockUser, passwordHash: validHash } as unknown as User)
        .mockResolvedValueOnce({ passwordHash: validHash } as unknown as User) // latest hash re-read under the lifecycle lock
        .mockResolvedValueOnce({ ...mockUser, passwordHash: validHash } as unknown as User); // notification auth-method lookup
      vi.mocked(prisma.refreshToken.updateMany).mockResolvedValueOnce({ count: 4 });

      await authService.changePassword(mockUser.id, 'password123', 'newpassword456');

      expect(prisma.refreshToken.updateMany).toHaveBeenCalledWith({
        where: { userId: mockUser.id },
        data: { isRevoked: true, expiresAt: new Date(0) },
      });
      expect(prisma.$executeRaw).toHaveBeenCalled();
    });

    it('rejects a new password equal to the current one and writes nothing (regression: reuse was accepted)', async () => {
      const validHash = await hashPassword('password123');
      vi.mocked(prisma.user.findUnique).mockResolvedValueOnce({ ...mockUser, passwordHash: validHash } as unknown as User);
      vi.mocked(prisma.refreshToken.updateMany).mockClear();

      await expect(authService.changePassword(mockUser.id, 'password123', 'password123')).rejects.toMatchObject({ code: 'PASSWORD_REUSED', statusCode: 422 });
      expect(prisma.refreshToken.updateMany).not.toHaveBeenCalled();
    });

    it('should take the user lifecycle advisory lock before any refresh_tokens statement during rotation', async () => {
      vi.mocked(prisma.refreshToken.findUnique).mockResolvedValueOnce(activeRow());
      vi.mocked(prisma.user.findUnique).mockResolvedValueOnce(mockUser as unknown as User);
      vi.mocked(prisma.refreshToken.findFirst).mockResolvedValueOnce({ id: 'tok-1', familyId: FAMILY_ID } as unknown as RefreshToken);
      vi.mocked(prisma.refreshToken.updateMany).mockResolvedValueOnce({ count: 1 });
      vi.mocked(prisma.refreshToken.create).mockResolvedValueOnce({ id: 'tok-2' } as unknown as RefreshToken);

      await authService.refreshSession(rawToken, 'customer');

      const lockOrder = vi.mocked(prisma.$executeRaw).mock.invocationCallOrder[0];
      expect(lockOrder).toBeLessThan(vi.mocked(prisma.refreshToken.findFirst).mock.invocationCallOrder[0]);
      expect(lockOrder).toBeLessThan(vi.mocked(prisma.refreshToken.updateMany).mock.invocationCallOrder[0]);
      expect(lockOrder).toBeLessThan(vi.mocked(prisma.refreshToken.create).mock.invocationCallOrder[0]);
      const [strings, userArg] = vi.mocked(prisma.$executeRaw).mock.calls[0] as unknown as [TemplateStringsArray, string];
      expect(strings.join('?')).toContain("pg_advisory_xact_lock(hashtext('user_token_lifecycle')");
      expect(userArg).toBe(mockUser.id);
    });

    it('should reject rotation and prevent successor insertion when racing password change commits first', async () => {
      vi.mocked(prisma.refreshToken.findUnique)
        .mockResolvedValueOnce(activeRow({ tokenHash: sha(rawToken) }));
      vi.mocked(prisma.user.findUnique).mockResolvedValueOnce(mockUser as unknown as User);
      // Racing password change committed first: the token is no longer eligible inside our transaction
      const transaction = {
        $executeRaw: vi.fn().mockResolvedValue(1),
        $queryRaw: vi.fn().mockResolvedValue([]),
        refreshToken: {
          findFirst: vi.fn().mockResolvedValue(null),
          updateMany: vi.fn(),
          create: vi.fn(),
        },
      };
      vi.mocked(prisma.$transaction).mockImplementationOnce(async (callback) =>
        (callback as unknown as (tx: typeof transaction) => Promise<unknown>)(transaction) as never);

      await expect(authService.refreshSession(rawToken, 'customer')).rejects.toMatchObject({
        statusCode: 401,
        code: 'SESSION_REVOKED',
      });

      expect(prisma.refreshToken.create).not.toHaveBeenCalled();
      expect(prisma.refreshToken.updateMany).not.toHaveBeenCalled();
    });

    it('should surface a transaction failure unchanged, without a 401, so the cookie is preserved', async () => {
      vi.mocked(prisma.refreshToken.findUnique).mockResolvedValueOnce(activeRow());
      vi.mocked(prisma.user.findUnique).mockResolvedValueOnce(mockUser as unknown as User);
      const failure = new Error('PostgreSQL transaction serialization failure');
      vi.mocked(prisma.$transaction).mockRejectedValueOnce(failure);

      await expect(authService.refreshSession(rawToken, 'customer')).rejects.toBe(failure);
    });

    it('should not swallow a failed statement and keep using the transaction (no pre-migration fallback)', async () => {
      vi.mocked(prisma.refreshToken.findUnique).mockResolvedValueOnce(activeRow());
      vi.mocked(prisma.user.findUnique).mockResolvedValueOnce(mockUser as unknown as User);
      vi.mocked(prisma.refreshToken.findFirst).mockResolvedValueOnce({ id: 'tok-1', familyId: FAMILY_ID } as unknown as RefreshToken);
      const missingColumn = new Error('column "replacedByTokenHash" of relation "refresh_tokens" does not exist');
      vi.mocked(prisma.refreshToken.updateMany).mockRejectedValueOnce(missingColumn);

      await expect(authService.refreshSession(rawToken, 'customer')).rejects.toBe(missingColumn);

      // The transaction stops at the failing statement: nothing is inserted after it.
      expect(prisma.refreshToken.create).not.toHaveBeenCalled();
    });

    it('should resolve successors with typed queries only (no raw SQL, no schema-compatibility catch)', async () => {
      vi.mocked(prisma.refreshToken.findUnique).mockResolvedValueOnce(
        { userId: mockUser.id, familyId: FAMILY_ID, replacedByTokenHash: 'hash-successor-db' } as unknown as RefreshToken
      );
      const durableSuccessor = activeRow({ id: 'tok-durable-succ', tokenHash: 'hash-successor-db' });
      vi.mocked(prisma.refreshToken.findFirst).mockResolvedValueOnce(durableSuccessor);

      const found = await authService['repository'].findRotationSuccessor(sha('db-durable-token'));

      expect(found).toEqual(durableSuccessor);
      expect(prisma.$queryRaw).not.toHaveBeenCalled();
    });

    it('should propagate a database error from the successor lookup instead of falling back to memory', async () => {
      const failure = new Error('connection terminated');
      vi.mocked(prisma.refreshToken.findUnique).mockRejectedValueOnce(failure);

      await expect(authService['repository'].findRotationSuccessor(sha('any'))).rejects.toBe(failure);
    });
  });

  it('rejects ADMIN email initiation, verification and resend at the customer service boundary', async () => {
    const admin = { id: '11111111-1111-4111-8111-111111111111', email: 'admin@example.test', pendingEmail: 'pending@example.test',
      passwordHash: 'hash', firstName: 'Admin', lastName: 'User', isActive: true, role: { name: 'ADMIN' } };
    vi.mocked(prisma.user.findUnique).mockResolvedValue(admin as never);

    await expect(authService.updateProfile(admin.id, { email: 'new@example.test' })).rejects.toMatchObject({ code: 'ADMIN_ENDPOINT_REQUIRED', statusCode: 403 });
    await expect(authService.verifyPendingEmailChange(admin.id, '123456')).rejects.toMatchObject({ code: 'ADMIN_ENDPOINT_REQUIRED', statusCode: 403 });
    await expect(authService.resendPendingEmailChange(admin.id)).rejects.toMatchObject({ code: 'ADMIN_ENDPOINT_REQUIRED', statusCode: 403 });
    expect(prisma.user.update).not.toHaveBeenCalled();
    expect(prisma.otpChallenge.updateMany).not.toHaveBeenCalled();
  });
});
