import type { Request, Response } from 'express';
import { createHash } from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  env: {
    NODE_ENV: 'production',
    FRONTEND_URL: 'https://electrohub-commerce.vercel.app',
    GOOGLE_CLIENT_ID: 'google-client-fixture',
    GOOGLE_CLIENT_SECRET: 'google-client-secret-fixture',
    GOOGLE_REDIRECT_URI: 'https://electrohub-commerce.vercel.app/api/auth/google/callback',
    JWT_SECRET: 'oauth-controller-test-signing-key-with-adequate-length',
  },
  verifyCode: vi.fn(),
  signIn: vi.fn(),
  verifyDeletionIdentity: vi.fn(),
  setRefreshCookie: vi.fn(),
  logInfo: vi.fn(),
  logError: vi.fn(),
  logWarn: vi.fn(),
  logDebug: vi.fn(),
}));

vi.mock('../config/env.js', () => ({ env: mocks.env }));
vi.mock('../providers/google.provider.js', () => ({ googleProvider: { verifyCode: mocks.verifyCode } }));
vi.mock('../services/google.service.js', () => ({
  GoogleService: class {
    signIn = mocks.signIn;
    verifyDeletionIdentity = mocks.verifyDeletionIdentity;
  },
}));
vi.mock('./auth.controller.js', () => ({ setRefreshCookie: mocks.setRefreshCookie }));
vi.mock('../services/account-deletion-proof.js', () => ({ createAccountDeletionProof: vi.fn() }));
vi.mock('../utils/logger.js', () => ({
  logger: { info: mocks.logInfo, error: mocks.logError, warn: mocks.logWarn, debug: mocks.logDebug },
}));

import { callbackGoogle, readGoogleTransaction, startGoogle } from './google.controller.js';

function responseDouble() {
  const response = {
    cookie: vi.fn((..._args: unknown[]) => undefined),
    clearCookie: vi.fn((..._args: unknown[]) => undefined),
    setHeader: vi.fn((..._args: unknown[]) => undefined),
    redirect: vi.fn((..._args: unknown[]) => undefined),
    type: vi.fn(() => response),
    send: vi.fn((..._args: unknown[]) => undefined),
  };
  return response as unknown as Response & typeof response;
}

function beginAuthorization() {
  const response = responseDouble();
  startGoogle({ id: 'start-request', query: {} } as unknown as Request, response);
  const transactionCall = response.cookie.mock.calls.find(([name]) => name === 'electrohub_google_transaction');
  const cookieValue = transactionCall?.[1];
  if (typeof cookieValue !== 'string') throw new Error('OAuth transaction cookie was not created.');
  return { cookieValue, transaction: readGoogleTransaction(cookieValue), response };
}

describe('production Google OAuth callback and redirects', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.verifyCode.mockResolvedValue({ sub: 'google-subject-fixture', email: 'customer@example.test', firstName: 'Test', lastName: 'Customer' });
    mocks.signIn.mockResolvedValue({ refreshToken: 'refresh-token-fixture', accessToken: 'access-token-fixture', user: { id: 'user-fixture' } });
  });

  it('starts authorization with the canonical callback, PKCE, and a short-lived HttpOnly cookie', () => {
    const { transaction, response } = beginAuthorization();
    const authorizationUrl = new URL(response.redirect.mock.calls[0]?.[0] as string);
    const cookieCall = response.cookie.mock.calls.find(([name]) => name === 'electrohub_google_transaction');

    expect(authorizationUrl.origin).toBe('https://accounts.google.com');
    expect(authorizationUrl.pathname).toBe('/o/oauth2/v2/auth');
    expect(authorizationUrl.searchParams.get('redirect_uri')).toBe(mocks.env.GOOGLE_REDIRECT_URI);
    expect(authorizationUrl.searchParams.get('state')).toBe(transaction.state);
    expect(authorizationUrl.searchParams.get('nonce')).toBe(transaction.nonce);
    expect(authorizationUrl.searchParams.get('code_challenge_method')).toBe('S256');
    expect(authorizationUrl.searchParams.get('code_challenge')).toBe(
      createHash('sha256').update(transaction.verifier).digest('base64url'),
    );
    expect(response.setHeader).toHaveBeenCalledWith('Cache-Control', 'no-store');
    expect(cookieCall?.[2]).toMatchObject({
      httpOnly: true,
      secure: true,
      sameSite: 'none',
      path: '/api/auth/google',
      maxAge: 5 * 60 * 1000,
    });
  });

  it('validates the state transaction, issues the refresh cookie, and redirects to frontend completion', async () => {
    const { cookieValue, transaction } = beginAuthorization();
    const response = responseDouble();

    await callbackGoogle({
      id: 'callback-request',
      cookies: { electrohub_google_transaction: cookieValue },
      query: { state: transaction.state, code: 'authorization-code-fixture' },
    } as unknown as Request, response);

    expect(mocks.verifyCode).toHaveBeenCalledWith('authorization-code-fixture', transaction.verifier, transaction.nonce, undefined);
    expect(mocks.signIn).toHaveBeenCalledWith(expect.objectContaining({ sub: 'google-subject-fixture' }), undefined);
    expect(mocks.setRefreshCookie).toHaveBeenCalledWith(response, 'refresh-token-fixture');
    expect(response.clearCookie).toHaveBeenCalledWith('electrohub_google_transaction', expect.objectContaining({ path: '/api/auth/google' }));
    expect(response.redirect).toHaveBeenCalledWith(303, 'https://electrohub-commerce.vercel.app/api/auth/google/complete');
    expect(response.cookie.mock.calls.some(([name]) => name === 'electrohub_google_transaction_completion')).toBe(true);
  });

  it('rejects a mismatched state without exchanging the authorization code', async () => {
    const { cookieValue } = beginAuthorization();
    const response = responseDouble();

    await callbackGoogle({
      id: 'callback-request',
      cookies: { electrohub_google_transaction: cookieValue },
      query: { state: 'mismatched-state', code: 'authorization-code-fixture' },
    } as unknown as Request, response);

    expect(mocks.verifyCode).not.toHaveBeenCalled();
    expect(mocks.signIn).not.toHaveBeenCalled();
    expect(response.redirect).toHaveBeenCalledWith(303, 'https://electrohub-commerce.vercel.app/api/auth/google/complete');
    expect(response.cookie.mock.calls.some(([name]) => name === 'electrohub_google_transaction_completion')).toBe(true);
  });
});
