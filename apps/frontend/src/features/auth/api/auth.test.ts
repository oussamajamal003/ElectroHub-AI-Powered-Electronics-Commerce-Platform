import { afterEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ apiClient: vi.fn(), refreshPath: vi.fn((scope: string) => `/api/auth/${scope}/refresh`), setAccessToken: vi.fn() }));
vi.mock('@/lib/api', () => mocks);

import { authApi } from './auth';

afterEach(() => {
  vi.clearAllMocks();
  vi.unstubAllEnvs();
});

describe('customer authentication proxy requests', () => {
  it('keeps password login and OTP verification on the frontend origin in production', async () => {
    vi.stubEnv('PROD', true);
    mocks.apiClient
      .mockResolvedValueOnce({ accessToken: 'login-token' })
      .mockResolvedValueOnce({ accessToken: 'verified-token' });

    await authApi.login({ email: 'customer@example.com', password: 'valid-password' });
    await authApi.verifyEmail({ email: 'customer@example.com', code: '123456' });

    expect(mocks.apiClient).toHaveBeenNthCalledWith(1, '/api/auth/login', expect.objectContaining({
      method: 'POST', sameOrigin: true,
    }));
    expect(mocks.apiClient).toHaveBeenNthCalledWith(2, '/api/auth/verify-email', expect.objectContaining({
      method: 'POST', sameOrigin: true,
    }));
    expect(mocks.setAccessToken).toHaveBeenNthCalledWith(1, 'login-token');
    expect(mocks.setAccessToken).toHaveBeenNthCalledWith(2, 'verified-token');
  });

  it('correlates Google refresh and current-user requests', async () => {
    vi.stubEnv('PROD', true);
    mocks.apiClient
      .mockResolvedValueOnce({ accessToken: 'opaque-access-token' })
      .mockResolvedValueOnce({ user: { id: 'user-id' } });

    await authApi.finishGoogle('79b17bb2-9c24-4f92-9ce4-b8e91b3df21f');

    expect(mocks.apiClient).toHaveBeenNthCalledWith(1, '/api/auth/customer/refresh', expect.objectContaining({
      method: 'POST', headers: { 'x-request-id': '79b17bb2-9c24-4f92-9ce4-b8e91b3df21f' },
    }));
    expect(mocks.apiClient).toHaveBeenNthCalledWith(2, '/api/auth/me', {
      headers: { 'x-request-id': '79b17bb2-9c24-4f92-9ce4-b8e91b3df21f' },
    });
    expect(mocks.setAccessToken).toHaveBeenCalledWith('opaque-access-token');
  });
});
