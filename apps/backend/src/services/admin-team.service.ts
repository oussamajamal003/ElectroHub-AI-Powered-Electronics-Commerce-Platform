import { notDeletedAdmin } from './admin-deletion-notice.js';
import { AdminInvitationDelivery, AdminInvitationStatus, Prisma, type AdminInvitation } from '@prisma/client';
import { prisma } from '../lib/prisma.js';
import { ADMIN_AUTH_TX } from '../lib/transaction-options.js';
import { AppError } from '../middleware/errorHandler.js';
import { hashPassword } from '../utils/hash.js';
import { lockUserTokenLifecycle, revokeAdminSessions } from '../repositories/auth.repository.js';
import { recordAdminAudit } from './admin-audit.js';
import { randomToken, sha256Hex } from './admin-crypto.js';
import { sendAdminInvitationEmail } from './admin-invitation-email.js';
import { adminMfaService, INVITE_ENROLLMENT_WINDOW_MS } from './admin-mfa.service.js';
import { DeliveryPublisher } from '../sockets/delivery.publisher.js';
import { adminNotifications } from './admin-notification.service.js';
import { activationDto } from './admin-activation.service.js';
import { lockOwnerLifecycle } from './admin-account.service.js';
import { env } from '../config/env.js';
import { PROVISIONABLE_SEED_EMAILS, SEED_ADMIN_EMAILS } from '../utils/admin-seed.js';
import { seedProvisioningRoutesEnabled } from '../utils/seed-provisioning-flag.js';

/**
 * Task 05.2 invitation-only administrator onboarding and team management. The ADMIN role is only ever assigned here, by the server,
 * to the exact email an invitation was issued for; the token is stored as a SHA-256 digest and consumed under a row lock.
 */
export const INVITATION_TTL_MS = 72 * 60 * 60 * 1000;
export const ADMIN_BOOTSTRAP_INVITATION_TTL_MS = 60 * 60 * 1000;
export const RESEND_COOLDOWN_MS = 60 * 1000;
const ADMIN_BOOTSTRAP_LOCK_KEY = 6_030_001;
const unavailable = () => new AppError('This invitation is invalid, expired or has already been used. Ask an owner for a new one.', 410, 'INVITATION_UNAVAILABLE');

export const normalizeEmail = (email: string) => email.toLowerCase().trim();

type InvitationWithInviter = AdminInvitation & { invitedBy: { firstName: string; lastName: string } | null };

function invitationDto(row: InvitationWithInviter, now = new Date()) {
  const status = row.status === AdminInvitationStatus.PENDING && row.expiresAt <= now ? 'EXPIRED' : row.status;
  return {
    id: row.id, email: row.email, status, deliveryStatus: row.deliveryStatus, grantManageAdmins: row.grantManageAdmins,
    expiresAt: row.expiresAt, createdAt: row.createdAt, lastSentAt: row.lastSentAt, sendCount: row.sendCount,
    acceptedAt: row.acceptedAt, revokedAt: row.revokedAt,
    invitedBy: row.invitedBy ? { name: `${row.invitedBy.firstName} ${row.invitedBy.lastName}`.trim() } : null,
  };
}

/**
 * Development seed mailboxes (admin1–2@electrohub.com) receive no email, so the console points Owners to operator setup instead.
 * Display only, and only where operator provisioning is enabled (never production): `recorded` is true when provenance is bound to
 * this exact user id; the operator CLI still re-checks provenance, the account and the target database itself.
 */
function seedAccount(user: { email: string; adminSeedIdentity: { seedEmail: string } | null }) {
  if (!seedProvisioningRoutesEnabled(env)) return null;
  const recorded = user.adminSeedIdentity?.seedEmail === user.email;
  // The primary Owner seed (admin@electrohub.com) also carries provenance but is never an operator-provisioning target.
  return (PROVISIONABLE_SEED_EMAILS as readonly string[]).includes(user.email) ? { recorded } : null;
}

interface Actor { userId: string; requestId?: string }

export class AdminTeamService {
  async listAdministrators(input: { page: number; pageSize: number; search?: string; actorId?: string }) {
    // Anonymized (deleted) administrators are never listed; the same predicate feeds the rows, the total and the page count.
    const where: Prisma.UserWhereInput = { role: { name: 'ADMIN' }, ...notDeletedAdmin, ...(input.search ? { OR: [
      { email: { contains: input.search, mode: 'insensitive' } }, { firstName: { contains: input.search, mode: 'insensitive' } },
      { lastName: { contains: input.search, mode: 'insensitive' } }] } : {}) };
    const [total, users] = await Promise.all([
      prisma.user.count({ where }),
      prisma.user.findMany({ where, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], skip: (input.page - 1) * input.pageSize, take: input.pageSize,
        select: { id: true, email: true, firstName: true, lastName: true, isActive: true, createdAt: true,
          adminSecurity: { select: { isOwner: true, canManageAdmins: true, mfaEnrolledAt: true, enrollmentAllowedUntil: true } },
          adminSeedIdentity: { select: { seedEmail: true } } } }),
    ]);
    const ids = users.map(user => user.id);
    const [totp, passkeys, logins, activations] = ids.length === 0 ? [[], [], [], []] : await Promise.all([
      prisma.adminMfaFactor.groupBy({ by: ['userId'], where: { userId: { in: ids }, verifiedAt: { not: null }, disabledAt: null }, _count: { _all: true } }),
      prisma.adminWebAuthnCredential.groupBy({ by: ['userId'], where: { userId: { in: ids }, revokedAt: null }, _count: { _all: true } }),
      prisma.securityEvent.groupBy({ by: ['userId'], where: { userId: { in: ids }, type: 'LOGIN_SUCCESS' }, _max: { createdAt: true } }),
      // The live activation per administrator (at most one PENDING row; expiry is derived).
      prisma.adminMfaActivation.findMany({ where: { userId: { in: ids }, status: 'PENDING', purpose: { not: 'SEED_PASSWORD_RECOVERY' } } }),
    ]);
    const count = (rows: { userId: string | null; _count: { _all: number } }[], id: string) => rows.find(row => row.userId === id)?._count._all ?? 0;
    return {
      data: users.map(user => ({
        id: user.id, email: user.email, firstName: user.firstName, lastName: user.lastName, isActive: user.isActive, createdAt: user.createdAt,
        isSelf: user.id === input.actorId,
        isOwner: user.adminSecurity?.isOwner ?? false, canManageAdmins: user.adminSecurity?.canManageAdmins ?? false,
        mfaEnrolled: count(totp, user.id) + count(passkeys, user.id) > 0,
        mfaActivation: (() => { const row = activations.find(item => item.userId === user.id); return row ? activationDto(row) : null; })(),
        enrollmentAuthorizedUntil: user.adminSecurity?.enrollmentAllowedUntil && user.adminSecurity.enrollmentAllowedUntil > new Date() ? user.adminSecurity.enrollmentAllowedUntil : null,
        lastLoginAt: logins.find(row => row.userId === user.id)?._max.createdAt ?? null,
        seedAccount: seedAccount(user),
      })),
      meta: { page: input.page, pageSize: input.pageSize, total, totalPages: Math.max(1, Math.ceil(total / input.pageSize)) },
    };
  }

  async listInvitations(input: { page: number; pageSize: number; status?: 'PENDING' | 'ACCEPTED' | 'REVOKED' | 'EXPIRED' }) {
    const now = new Date();
    const where: Prisma.AdminInvitationWhereInput = input.status === 'EXPIRED' ? { status: 'PENDING', expiresAt: { lte: now } }
      : input.status === 'PENDING' ? { status: 'PENDING', expiresAt: { gt: now } } : input.status ? { status: input.status } : {};
    const [total, rows] = await Promise.all([
      prisma.adminInvitation.count({ where }),
      prisma.adminInvitation.findMany({ where, orderBy: [{ createdAt: 'desc' }, { id: 'asc' }], skip: (input.page - 1) * input.pageSize, take: input.pageSize,
        include: { invitedBy: { select: { firstName: true, lastName: true } } } }),
    ]);
    return { data: rows.map(row => invitationDto(row, now)), meta: { page: input.page, pageSize: input.pageSize, total, totalPages: Math.max(1, Math.ceil(total / input.pageSize)) } };
  }

  private async deliver(invitationId: string, to: string, token: string, tokenHash: string, inviterId: string | null, expiresAt: Date) {
    const inviter = inviterId ? await prisma.user.findUnique({ where: { id: inviterId }, select: { firstName: true, lastName: true } }) : null;
    const sent = await sendAdminInvitationEmail({ to, token, expiresAt, inviterName: inviter ? `${inviter.firstName} ${inviter.lastName}`.trim() : null });
    // A slow provider completion must not overwrite delivery status for a newer token generation.
    await prisma.adminInvitation.updateMany({ where: { id: invitationId, tokenHash },
      data: { deliveryStatus: sent ? AdminInvitationDelivery.SENT : AdminInvitationDelivery.FAILED, lastSentAt: new Date(), sendCount: { increment: 1 } } });
    const updated = await prisma.adminInvitation.findUnique({ where: { id: invitationId },
      include: { invitedBy: { select: { firstName: true, lastName: true } } } });
    if (!updated) throw new AppError('Invitation not found.', 404, 'NOT_FOUND');
    return invitationDto(updated);
  }

  async createInvitation(actor: Actor, input: { email: string; grantManageAdmins: boolean }) {
    const email = normalizeEmail(input.email);
    const token = randomToken();
    const tokenHash = sha256Hex(token);
    const expiresAt = new Date(Date.now() + INVITATION_TTL_MS);
    const invitation = await prisma.$transaction(async tx => {
      const actorSecurity = await tx.adminAccountSecurity.findUnique({ where: { userId: actor.userId }, select: { isOwner: true } });
      if (input.grantManageAdmins && !actorSecurity?.isOwner) {
        throw new AppError('Only an owner can grant administrator-management access.', 403, 'CAPABILITY_REQUIRED');
      }
      const account = await tx.user.findFirst({ where: { email: { equals: email, mode: 'insensitive' } }, select: { role: { select: { name: true } } } });
      if (account?.role.name === 'ADMIN') {
        throw new AppError('An administrator account already exists for this email address.', 409, 'ADMIN_ALREADY_EXISTS');
      }
      if (account || await tx.user.findFirst({ where: { pendingEmail: { equals: email, mode: 'insensitive' } }, select: { id: true } })) {
        throw new AppError('An account already exists for this email address.', 409, 'ACCOUNT_EXISTS');
      }
      const pending = await tx.adminInvitation.findFirst({ where: { email, status: AdminInvitationStatus.PENDING } });
      if (pending && pending.expiresAt > new Date()) {
        throw new AppError('An invitation is already pending for this email. Resend it instead.', 409, 'INVITATION_EXISTS');
      }
      // An expired pending invitation is closed (kept as history) so the one-pending-per-email index admits the new one.
      if (pending) await tx.adminInvitation.update({ where: { id: pending.id }, data: { status: AdminInvitationStatus.REVOKED, revokedAt: new Date() } });
      const created = await tx.adminInvitation.create({ data: { email, tokenHash, invitedById: actor.userId, expiresAt,
        grantManageAdmins: input.grantManageAdmins, lastSentAt: new Date() } });
      await recordAdminAudit({ actorId: actor.userId, action: 'ADMIN_INVITATION_CREATED', resourceType: 'admin_invitation', resourceId: created.id,
        outcome: 'SUCCESS', details: { grantManageAdmins: input.grantManageAdmins }, requestId: actor.requestId }, tx);
      return created;
    }, ADMIN_AUTH_TX).catch(error => {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new AppError('An invitation is already pending for this email. Resend it instead.', 409, 'INVITATION_EXISTS');
      }
      throw error;
    });
    // Provider call outside the transaction; a failed send is recorded as FAILED and can be resent — no privilege is created by it.
    return this.deliver(invitation.id, email, token, tokenHash, actor.userId, expiresAt);
  }

  /** Operator-only initial-owner path. No HTTP route calls this method; the guarded interactive CLI is the only entry point. */
  async createBootstrapInvitation(input: { email: string; authorizationReference: string }) {
    const email = normalizeEmail(input.email);
    const authorizationReference = input.authorizationReference.trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 255) {
      throw new AppError('A valid initial administrator email is required.', 400, 'INVALID_EMAIL');
    }
    if ((SEED_ADMIN_EMAILS as readonly string[]).includes(email)) {
      throw new AppError('Development seed administrator identities cannot be used for the PROD bootstrap.', 400, 'SEED_ADMIN_EMAIL_REFUSED');
    }
    if (authorizationReference.length < 4 || authorizationReference.length > 200 || /[\r\n\0]/.test(authorizationReference)) {
      throw new AppError('A valid operator authorization reference is required.', 400, 'BOOTSTRAP_AUTHORIZATION_REQUIRED');
    }

    const token = randomToken();
    const tokenHash = sha256Hex(token);
    const now = new Date();
    const expiresAt = new Date(now.getTime() + ADMIN_BOOTSTRAP_INVITATION_TTL_MS);
    const invitation = await prisma.$transaction(async tx => {
      // Serialize operator bootstrap issuance and acceptance without blocking normal admin invitation operations.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(${ADMIN_BOOTSTRAP_LOCK_KEY})`;
      if (await tx.user.count({ where: { role: { name: 'ADMIN' } } }) > 0) {
        throw new AppError('Initial administrator bootstrap is unavailable because an administrator already exists.', 409, 'BOOTSTRAP_UNAVAILABLE');
      }
      if (await tx.adminAccountSecurity.count({ where: { isOwner: true } }) > 0) {
        throw new AppError('Initial administrator bootstrap is unavailable because an Owner already exists.', 409, 'BOOTSTRAP_UNAVAILABLE');
      }
      const acceptedBootstrap = await tx.adminInvitation.findFirst({ where: { isBootstrap: true, status: AdminInvitationStatus.ACCEPTED }, select: { id: true } });
      if (acceptedBootstrap) {
        throw new AppError('Initial administrator bootstrap has already been completed.', 409, 'BOOTSTRAP_ALREADY_USED');
      }

      const account = await tx.user.findFirst({ where: { email: { equals: email, mode: 'insensitive' } }, select: { role: { select: { name: true } } } });
      if (account || await tx.user.findFirst({ where: { pendingEmail: { equals: email, mode: 'insensitive' } }, select: { id: true } })) {
        throw new AppError('An account already exists for this email address.', 409, 'ACCOUNT_EXISTS');
      }

      const pending = await tx.adminInvitation.findFirst({ where: { isBootstrap: true, status: AdminInvitationStatus.PENDING } });
      if (pending && pending.expiresAt > now && pending.deliveryStatus !== AdminInvitationDelivery.FAILED) {
        throw new AppError('An initial administrator invitation is already pending.', 409, 'BOOTSTRAP_INVITATION_PENDING');
      }
      if (pending) {
        await tx.adminInvitation.update({ where: { id: pending.id }, data: { status: AdminInvitationStatus.REVOKED, revokedAt: now } });
        await recordAdminAudit({ actorId: null, action: 'ADMIN_BOOTSTRAP_INVITATION_REVOKED', resourceType: 'admin_invitation', resourceId: pending.id,
          outcome: 'SUCCESS', details: { authorizationReference } }, tx);
      }

      const created = await tx.adminInvitation.create({ data: { email, tokenHash, invitedById: null, isBootstrap: true,
        grantManageAdmins: true, expiresAt, lastSentAt: now } });
      await recordAdminAudit({ actorId: null, action: 'ADMIN_BOOTSTRAP_INVITATION_CREATED', resourceType: 'admin_invitation', resourceId: created.id,
        outcome: 'SUCCESS', details: { authorizationReference, expiresAt: expiresAt.toISOString() } }, tx);
      return created;
    }, ADMIN_AUTH_TX).catch(error => {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new AppError('An initial administrator invitation is already pending.', 409, 'BOOTSTRAP_INVITATION_PENDING');
      }
      throw error;
    });

    // Token is kept in memory and sent only to the operator-approved mailbox; it is never returned or logged.
    return this.deliver(invitation.id, email, token, tokenHash, null, expiresAt);
  }

  async resendInvitation(actor: Actor, id: string) {
    const token = randomToken();
    const tokenHash = sha256Hex(token);
    const expiresAt = new Date(Date.now() + INVITATION_TTL_MS);
    const invitation = await prisma.$transaction(async tx => {
      const rows = await tx.$queryRaw<{ id: string; status: AdminInvitationStatus; lastSentAt: Date | null; email: string }[]>`
        SELECT "id", "status", "lastSentAt", "email" FROM "admin_invitations" WHERE "id" = ${id}::uuid FOR UPDATE`;
      const row = rows[0];
      if (!row) throw new AppError('Invitation not found.', 404, 'NOT_FOUND');
      if (row.status !== AdminInvitationStatus.PENDING) throw new AppError('Only a pending invitation can be resent.', 409, 'INVITATION_NOT_PENDING');
      if (row.lastSentAt && Date.now() - row.lastSentAt.getTime() < RESEND_COOLDOWN_MS) {
        throw new AppError('This invitation was sent moments ago. Wait a minute before resending.', 429, 'RESEND_COOLDOWN');
      }
      // Reserve the cooldown with the token replacement, before calling the email provider. Since the row is locked, a
      // concurrent resend sees this timestamp and cannot replace the token while the first email is still being sent.
      await tx.adminInvitation.update({ where: { id }, data: { tokenHash, expiresAt,
        deliveryStatus: AdminInvitationDelivery.PENDING, lastSentAt: new Date() } });
      await recordAdminAudit({ actorId: actor.userId, action: 'ADMIN_INVITATION_RESENT', resourceType: 'admin_invitation', resourceId: id, outcome: 'SUCCESS',
        requestId: actor.requestId }, tx);
      return row;
    }, ADMIN_AUTH_TX);
    return this.deliver(invitation.id, invitation.email, token, tokenHash, actor.userId, expiresAt);
  }

  async revokeInvitation(actor: Actor, id: string) {
    return prisma.$transaction(async tx => {
      const rows = await tx.$queryRaw<{ status: AdminInvitationStatus }[]>`SELECT "status" FROM "admin_invitations" WHERE "id" = ${id}::uuid FOR UPDATE`;
      if (!rows[0]) throw new AppError('Invitation not found.', 404, 'NOT_FOUND');
      if (rows[0].status === AdminInvitationStatus.ACCEPTED) throw new AppError('An accepted invitation cannot be revoked.', 409, 'INVITATION_ACCEPTED');
      if (rows[0].status === AdminInvitationStatus.PENDING) {
        await tx.adminInvitation.update({ where: { id }, data: { status: AdminInvitationStatus.REVOKED, revokedAt: new Date() } });
        await recordAdminAudit({ actorId: actor.userId, action: 'ADMIN_INVITATION_REVOKED', resourceType: 'admin_invitation', resourceId: id,
          outcome: 'SUCCESS', requestId: actor.requestId }, tx);
      }
      const row = await tx.adminInvitation.findUniqueOrThrow({ where: { id }, include: { invitedBy: { select: { firstName: true, lastName: true } } } });
      return invitationDto(row);
    }, ADMIN_AUTH_TX);
  }

  // ── Public, token-bound ──────────────────────────────────────────────────
  async previewInvitation(token: string) {
    if (typeof token !== 'string' || token.length < 20 || token.length > 200) throw unavailable();
    const invitation = await prisma.adminInvitation.findUnique({ where: { tokenHash: sha256Hex(token) }, select: { email: true, status: true, expiresAt: true, acceptedUserId: true } });
    if (invitation?.status === AdminInvitationStatus.ACCEPTED && invitation.acceptedUserId) {
      const security = await prisma.adminAccountSecurity.findUnique({ where: { userId: invitation.acceptedUserId },
        select: { enrollmentAllowedUntil: true, mfaEnrolledAt: true } });
      if (security?.mfaEnrolledAt === null && security.enrollmentAllowedUntil && security.enrollmentAllowedUntil > new Date()) {
        throw new AppError('This invitation was already accepted. Sign in with the password you created to finish two-step verification.',
          409, 'INVITATION_SETUP_PENDING');
      }
    }
    if (!invitation || invitation.status !== AdminInvitationStatus.PENDING || invitation.expiresAt <= new Date()) throw unavailable();
    return { email: invitation.email, expiresAt: invitation.expiresAt };
  }

  async acceptInvitation(input: { token: string; firstName: string; lastName: string; password: string }) {
    if (typeof input.token !== 'string' || input.token.length < 20 || input.token.length > 200) throw unavailable();
    const passwordHash = await hashPassword(input.password); // bcrypt outside the transaction
    const tokenHash = sha256Hex(input.token);
    const { created: user, invitedById } = await prisma.$transaction(async tx => {
      const rows = await tx.$queryRaw<{ id: string; email: string; status: AdminInvitationStatus; expiresAt: Date; grantManageAdmins: boolean;
        invitedById: string | null; isBootstrap: boolean }[]>`
        SELECT "id", "email", "status", "expiresAt", "grantManageAdmins", "invitedById", "isBootstrap" FROM "admin_invitations" WHERE "tokenHash" = ${tokenHash} FOR UPDATE`;
      const invitation = rows[0];
      if (!invitation || invitation.status !== AdminInvitationStatus.PENDING || invitation.expiresAt <= new Date()) throw unavailable();
      if (invitation.isBootstrap) {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(${ADMIN_BOOTSTRAP_LOCK_KEY})`;
        const existingAdmin = await tx.user.count({ where: { role: { name: 'ADMIN' } } });
        const existingOwner = await tx.adminAccountSecurity.count({ where: { isOwner: true } });
        const earlierBootstrap = await tx.adminInvitation.findFirst({ where: { isBootstrap: true, status: AdminInvitationStatus.ACCEPTED,
          id: { not: invitation.id } }, select: { id: true } });
        if (existingAdmin > 0 || existingOwner > 0 || earlierBootstrap) throw unavailable();
      }
      if (await tx.user.findFirst({ where: { OR: [{ email: invitation.email }, { pendingEmail: invitation.email }] }, select: { id: true } })) {
        throw new AppError('An account already exists for this email address. Ask an owner for help.', 409, 'ACCOUNT_EXISTS');
      }
      // A clean production database may have the enum/schema but no ADMIN lookup row because the development seed is refused there.
      // Only the already-authorized one-time bootstrap acceptance creates this fixed role; regular invitations still require it.
      const role = invitation.isBootstrap
        ? await tx.role.upsert({ where: { name: 'ADMIN' }, update: {},
            create: { name: 'ADMIN', description: 'Administrator with full platform access' }, select: { id: true } })
        : await tx.role.findUnique({ where: { name: 'ADMIN' }, select: { id: true } });
      if (!role) throw new AppError('Administrator onboarding is unavailable.', 503, 'ONBOARDING_UNAVAILABLE');
      const now = new Date();
      // Possession of the emailed single-use token proves ownership of the invitation address (plan decision 9).
      const created = await tx.user.create({ data: { email: invitation.email, passwordHash, firstName: input.firstName.trim(), lastName: input.lastName.trim(),
        roleId: role.id, isActive: true, emailVerifiedAt: now }, include: { role: true } });
      await tx.adminAccountSecurity.create({ data: { userId: created.id, isOwner: invitation.isBootstrap,
        canManageAdmins: invitation.isBootstrap || invitation.grantManageAdmins,
        enrollmentAllowedUntil: new Date(now.getTime() + INVITE_ENROLLMENT_WINDOW_MS) } });
      await tx.adminInvitation.update({ where: { id: invitation.id }, data: { status: AdminInvitationStatus.ACCEPTED, acceptedAt: now, acceptedUserId: created.id } });
      await recordAdminAudit({ actorId: created.id, action: 'ADMIN_INVITATION_ACCEPTED', resourceType: 'admin_invitation', resourceId: invitation.id,
        outcome: 'SUCCESS', details: { invitedById: invitation.invitedById, bootstrap: invitation.isBootstrap } }, tx);
      return { created, invitedById: invitation.invitedById };
    }, ADMIN_AUTH_TX);
    // After commit, fire-and-forget; governed by the inviter's "invitation accepted" preference.
    adminNotifications.notifyInvitationAccepted(invitedById);
    // No session yet: the new administrator continues straight into mandatory first-factor enrollment.
    return adminMfaService.startLogin(user);
  }

  async setAccess(actor: Actor, targetId: string, input: { isActive?: boolean; canManageAdmins?: boolean }) {
    if (targetId === actor.userId) throw new AppError('You cannot change your own access.', 409, 'SELF_CHANGE');
    const result = await prisma.$transaction(async tx => {
      // A deactivation can remove an Owner: take the shared owner lock before the user lock, the order every owner-affecting
      // operation uses, so concurrent owner changes serialize and cannot deadlock.
      if (input.isActive === false) await lockOwnerLifecycle(tx);
      await lockUserTokenLifecycle(tx, targetId);
      const target = await tx.user.findFirst({ where: { id: targetId, role: { name: 'ADMIN' }, ...notDeletedAdmin },
        select: { id: true, isActive: true, adminSecurity: { select: { isOwner: true, canManageAdmins: true } } } });
      if (!target) throw new AppError('Administrator not found.', 404, 'NOT_FOUND');
      if (input.isActive === false && target.adminSecurity?.isOwner) {
        const activeOwners = await tx.adminAccountSecurity.count({ where: { isOwner: true, user: { isActive: true } } });
        if (activeOwners <= 1) throw new AppError('The last active owner cannot be deactivated.', 409, 'LAST_OWNER');
      }
      if (input.canManageAdmins !== undefined) {
        await tx.adminAccountSecurity.upsert({ where: { userId: targetId }, create: { userId: targetId, canManageAdmins: input.canManageAdmins },
          update: { canManageAdmins: input.canManageAdmins } });
      }
      if (input.isActive !== undefined && input.isActive !== target.isActive) {
        await tx.user.update({ where: { id: targetId }, data: { isActive: input.isActive } });
        if (!input.isActive) {
          await tx.refreshToken.updateMany({ where: { userId: targetId }, data: { isRevoked: true, expiresAt: new Date(0) } });
          await revokeAdminSessions(tx, { userId: targetId }, 'DEACTIVATED');
        }
      }
      await recordAdminAudit({ actorId: actor.userId, action: 'ADMIN_ACCESS_CHANGED', resourceType: 'admin_user', resourceId: targetId, outcome: 'SUCCESS',
        details: { isActive: input.isActive ?? null, canManageAdmins: input.canManageAdmins ?? null }, requestId: actor.requestId }, tx);
      return tx.user.findUniqueOrThrow({ where: { id: targetId }, select: { id: true, isActive: true, adminSecurity: { select: { isOwner: true, canManageAdmins: true } } } });
    }, ADMIN_AUTH_TX);
    if (input.isActive === false) DeliveryPublisher.disconnectUser(targetId, 'LOGOUT');
    return { id: result.id, isActive: result.isActive, isOwner: result.adminSecurity?.isOwner ?? false, canManageAdmins: result.adminSecurity?.canManageAdmins ?? false };
  }
}

export const adminTeamService = new AdminTeamService();
