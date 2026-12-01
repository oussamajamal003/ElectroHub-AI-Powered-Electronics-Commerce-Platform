import { afterEach, describe, expect, it, vi } from 'vitest';
import { logGoogleOAuthStage } from './oauthDiagnostics';

describe('Google OAuth opt-in diagnostics', () => {
  afterEach(() => {
    window.history.replaceState({}, '', '/');
    vi.restoreAllMocks();
  });

  it('emits no console output unless the diagnostics query flag is present', () => {
    const info = vi.spyOn(console, 'info').mockImplementation(() => undefined);
    logGoogleOAuthStage('79b17bb2-9c24-4f92-9ce4-b8e91b3df21f', 'attempt_started');
    expect(info).not.toHaveBeenCalled();
  });

  it('keeps only the allowlisted correlation, stage, and error fields', () => {
    window.history.replaceState({}, '', '/?oauthDiagnostics=1');
    const info = vi.spyOn(console, 'info').mockImplementation(() => undefined);
    const unsafeFields = {
      status: 'failure',
      httpStatus: 401,
      requestId: 'request-123',
      errorCode: 'REFRESH_TOKEN_MISSING',
      backendStage: 'attacker-controlled@example.invalid',
      accessToken: 'must-not-be-logged',
      cookie: 'must-not-be-logged',
    } as never;

    logGoogleOAuthStage('79b17bb2-9c24-4f92-9ce4-b8e91b3df21f', 'customer_refresh_failed', unsafeFields);

    expect(info).toHaveBeenCalledWith('[ElectroHub OAuth]', expect.objectContaining({
      correlationId: '79b17bb2-9c24-4f92-9ce4-b8e91b3df21f',
      stage: 'customer_refresh_failed',
      httpStatus: 401,
      requestId: 'request-123',
      errorCode: 'REFRESH_TOKEN_MISSING',
    }));
    expect(JSON.stringify(info.mock.calls)).not.toContain('must-not-be-logged');
    expect(JSON.stringify(info.mock.calls)).not.toContain('attacker-controlled');
  });
});
