import { describe, expect, it, vi } from 'vitest';
vi.mock('../../repositories/google.repository.js', () => ({ GoogleRepository: class {} }));
vi.mock('../auth.service.js', () => ({ AuthService: class {} }));
import { GoogleService } from '../google.service.js';
import type { GoogleRepository } from '../../repositories/google.repository.js';
import type { AuthService } from '../auth.service.js';
import { logger } from '../../utils/logger.js';

describe('Google sign-in diagnostics for linked customers', () => {
  it('persists an existing linked customer session and logs only safe correlated stages', async () => {
    const correlationId = '79b17bb2-9c24-4f92-9ce4-b8e91b3df21f';
    const identity = { sub: 'private-google-subject', email: 'private@example.invalid', firstName: 'Private', lastName: 'Customer' };
    const repository = {
      findIdentity: vi.fn().mockResolvedValue({ user: { id: 'private-user-id' } }),
      findUser: vi.fn(),
      createCustomer: vi.fn(),
      recordLogin: vi.fn().mockResolvedValue(undefined),
    };
    const session = {
      accessToken: 'private-access-token',
      refreshToken: 'private-refresh-token',
      user: { id: 'private-user-id', email: identity.email, role: 'CUSTOMER' },
    };
    const auth = { establishCustomerSession: vi.fn().mockResolvedValue(session) };
    const diagnosticLog = vi.spyOn(logger, 'info');
    const service = new GoogleService(repository as unknown as GoogleRepository, auth as unknown as AuthService);

    const result = await service.signIn(identity, correlationId);

    expect(result).toBe(session);
    expect(repository.findIdentity).toHaveBeenCalledWith(identity.sub);
    expect(repository.findUser).not.toHaveBeenCalled();
    expect(repository.createCustomer).not.toHaveBeenCalled();
    expect(auth.establishCustomerSession).toHaveBeenCalledWith('private-user-id');
    expect(repository.recordLogin).toHaveBeenCalledWith('private-user-id');
    const calls = diagnosticLog.mock.calls as unknown as Array<[string, Record<string, unknown>]>;
    const stages = calls.map(([, fields]) => fields).filter(fields => fields?.correlationId === correlationId);
    expect(stages.map(fields => fields?.stage)).toEqual(expect.arrayContaining([
      'linked_identity_lookup', 'customer_status_role_and_session_creation', 'customer_session_persistence', 'login_audit_persistence',
    ]));
    expect(JSON.stringify(stages)).not.toContain(identity.email);
    expect(JSON.stringify(stages)).not.toContain(identity.sub);
    expect(JSON.stringify(stages)).not.toContain('private-user-id');
    expect(JSON.stringify(stages)).not.toContain('private-access-token');
    expect(JSON.stringify(stages)).not.toContain('private-refresh-token');
  });

  it('records safe ineligibility when the linked customer fails status or role checks', async () => {
    const correlationId = '0cc88f80-895a-4b4d-afc3-65e4c4772e82';
    const identity = { sub: 'private-google-subject', email: 'private@example.invalid', firstName: 'Private', lastName: 'Customer' };
    const repository = {
      findIdentity: vi.fn().mockResolvedValue({ user: { id: 'private-user-id' } }),
      findUser: vi.fn(), createCustomer: vi.fn(), recordLogin: vi.fn(),
    };
    const auth = { establishCustomerSession: vi.fn().mockRejectedValue(new Error('Invalid credentials')) };
    const diagnosticLog = vi.spyOn(logger, 'info');
    const service = new GoogleService(repository as unknown as GoogleRepository, auth as unknown as AuthService);

    await expect(service.signIn(identity, correlationId)).rejects.toMatchObject({ code: 'GOOGLE_ACCOUNT_UNAVAILABLE' });

    const calls = diagnosticLog.mock.calls as unknown as Array<[string, Record<string, unknown>]>;
    const stages = calls.map(([, fields]) => fields).filter(fields => fields?.correlationId === correlationId);
    expect(stages).toEqual(expect.arrayContaining([
      expect.objectContaining({ stage: 'customer_status_role_and_session_creation', outcome: 'failed', errorCode: 'ACCOUNT_INELIGIBLE' }),
    ]));
    expect(repository.recordLogin).not.toHaveBeenCalled();
    expect(JSON.stringify(stages)).not.toContain(identity.email);
    expect(JSON.stringify(stages)).not.toContain('private-user-id');
  });
});
