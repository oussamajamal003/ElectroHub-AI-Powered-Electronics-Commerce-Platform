import { GoogleRepository } from '../repositories/google.repository.js';
import { GoogleIdentity } from '../providers/google.provider.js';
import { AuthService } from './auth.service.js';
import { verifyPassword } from '../utils/hash.js';
import { AppError } from '../middleware/errorHandler.js';
import { logger } from '../utils/logger.js';

const conflict = (error: unknown) => typeof error === 'object' && error !== null && 'code' in error && error.code === 'P2002';
const safeCode = (error: unknown) => {
  const code = typeof error === 'object' && error !== null && 'code' in error ? error.code : undefined;
  return typeof code === 'string' && /^[A-Z0-9_]{1,80}$/.test(code) ? code : 'UNCLASSIFIED';
};

export class GoogleService {
  constructor(private repository = new GoogleRepository(), private auth = new AuthService()) {}

  async signIn(identity: GoogleIdentity, correlationId?: string) {
    this.stage(correlationId, 'linked_identity_lookup', 'started');
    let linked: Awaited<ReturnType<GoogleRepository['findIdentity']>>;
    try { linked = await this.repository.findIdentity(identity.sub); }
    catch (error) {
      this.stage(correlationId, 'linked_identity_lookup', 'failed', safeCode(error));
      throw error;
    }
    this.stage(correlationId, 'linked_identity_lookup', linked ? 'linked_identity_found' : 'no_linked_identity');
    if (linked) return this.session(linked.user.id, correlationId);
    this.stage(correlationId, 'existing_email_lookup', 'started');
    let existing: Awaited<ReturnType<GoogleRepository['findUser']>>;
    try { existing = await this.repository.findUser(identity.email); }
    catch (error) {
      this.stage(correlationId, 'existing_email_lookup', 'failed', safeCode(error));
      throw error;
    }
    if (existing) {
      // A concurrent first sign-in may have committed this user together with this exact identity between the two reads above.
      let created: Awaited<ReturnType<GoogleRepository['findIdentity']>>;
      try { created = await this.repository.findIdentity(identity.sub); }
      catch (error) {
        this.stage(correlationId, 'linked_identity_lookup', 'failed', safeCode(error));
        throw error;
      }
      if (created) {
        this.stage(correlationId, 'existing_email_lookup', 'concurrent_link_found');
        return this.session(created.user.id, correlationId);
      }
      this.stage(correlationId, 'existing_email_lookup', 'password_linking_required');
      return { linkingRequired: true as const };
    }
    this.stage(correlationId, 'existing_email_lookup', 'no_account_found');
    try {
      this.stage(correlationId, 'customer_account_creation', 'started');
      const user = await this.repository.createCustomer(identity, correlationId);
      this.stage(correlationId, 'customer_account_creation', 'succeeded');
      return this.session(user.id, correlationId);
    } catch (error) {
      if (!conflict(error)) {
        this.stage(correlationId, 'customer_account_creation', 'failed', safeCode(error));
        throw error;
      }
      let winner: Awaited<ReturnType<GoogleRepository['findIdentity']>>;
      try { winner = await this.repository.findIdentity(identity.sub); }
      catch (lookupError) {
        this.stage(correlationId, 'linked_identity_lookup', 'failed', safeCode(lookupError));
        throw lookupError;
      }
      if (winner) {
        this.stage(correlationId, 'customer_account_creation', 'concurrent_identity_found');
        return this.session(winner.user.id, correlationId);
      }
      let conflictingEmail: Awaited<ReturnType<GoogleRepository['findUser']>>;
      try { conflictingEmail = await this.repository.findUser(identity.email); }
      catch (lookupError) {
        this.stage(correlationId, 'existing_email_lookup', 'failed', safeCode(lookupError));
        throw lookupError;
      }
      if (conflictingEmail) {
        this.stage(correlationId, 'customer_account_creation', 'concurrent_email_conflict');
        return { linkingRequired: true as const };
      }
      this.stage(correlationId, 'customer_account_creation', 'failed', safeCode(error));
      throw new AppError('Google sign-in could not be completed. Please try again.', 409, 'GOOGLE_CONFLICT');
    }
  }

  async link(identity: GoogleIdentity, password: string) {
    const user = await this.repository.findUser(identity.email);
    if (!user || user.email !== identity.email || !user.isActive || !user.emailVerifiedAt || user.role.name !== 'CUSTOMER' || !user.passwordHash || !await verifyPassword(password, user.passwordHash)) {
      throw new AppError('Unable to connect Google. Check your account password and verified email.', 400, 'GOOGLE_LINK_FAILED');
    }
    const linked = await this.repository.findIdentity(identity.sub);
    if (linked && linked.userId !== user.id) throw new AppError('Unable to connect this Google account.', 409, 'GOOGLE_LINK_CONFLICT');
    if (!linked) {
      try {
        if (!await this.repository.connect(user.id, identity, user.passwordHash)) throw new AppError('Unable to connect Google. Please sign in again.', 400, 'GOOGLE_LINK_FAILED');
      } catch (error) {
        if (!conflict(error)) throw error;
        const winner = await this.repository.findIdentity(identity.sub);
        if (!winner || winner.userId !== user.id) throw new AppError('Unable to connect this Google account.', 409, 'GOOGLE_LINK_CONFLICT');
      }
    }
    return this.session(user.id);
  }

  async verifyDeletionIdentity(userId: string, subject: string) {
    const linked = await this.repository.findIdentity(subject);
    if (!linked || linked.user.id !== userId || !linked.user.isActive || linked.user.role.name !== 'CUSTOMER') {
      throw new AppError('The Google account does not match this ElectroHub account.', 403, 'ACCOUNT_REAUTH_IDENTITY_MISMATCH');
    }
  }

  private async session(userId: string, correlationId?: string) {
    let result;
    this.stage(correlationId, 'customer_status_role_and_session_creation', 'started');
    this.stage(correlationId, 'customer_session_persistence', 'started');
    try { result = await this.auth.establishCustomerSession(userId); }
    catch (error) {
      const code = error instanceof Error && error.message === 'Invalid credentials' ? 'ACCOUNT_INELIGIBLE' : safeCode(error);
      this.stage(correlationId, 'customer_status_role_and_session_creation', 'failed', code);
      this.stage(correlationId, 'customer_session_persistence', 'failed', code);
      if (error instanceof Error && error.message === 'Invalid credentials') throw new AppError('Google sign-in is unavailable for this account.', 403, 'GOOGLE_ACCOUNT_UNAVAILABLE');
      throw error;
    }
    this.stage(correlationId, 'customer_status_role_and_session_creation', 'succeeded');
    this.stage(correlationId, 'customer_session_persistence', 'succeeded');
    try {
      await this.repository.recordLogin(userId);
      this.stage(correlationId, 'login_audit_persistence', 'succeeded');
    } catch (error) {
      this.stage(correlationId, 'login_audit_persistence', 'failed', safeCode(error));
      throw error;
    }
    return result;
  }

  private stage(correlationId: string | undefined, stage: string, outcome: string, errorCode?: string) {
    if (!correlationId) return;
    logger.info('GOOGLE_OAUTH_STAGE', {
      operation: `auth.google.${stage}`,
      correlationId,
      stage,
      outcome,
      ...(errorCode ? { errorCode } : {}),
    });
  }
}
