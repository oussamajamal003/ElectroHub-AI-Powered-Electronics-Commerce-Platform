import { afterEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
vi.mock('../src/lib/prisma.js', () => ({ prisma: {} }));
import app from '../src/app.js';
import { env } from '../src/config/env.js';
import { logger } from '../src/utils/logger.js';
import { googleProvider } from '../src/providers/google.provider.js';
import { GoogleService } from '../src/services/google.service.js';

const original = { ...env };
afterEach(() => { Object.assign(env, original); vi.restoreAllMocks(); });

describe('Google local callback configuration', () => {
  const configure = () => {
    env.NODE_ENV = 'development';
    env.PORT = 5000;
    env.FRONTEND_URL = 'http://localhost:3000';
    env.GOOGLE_REDIRECT_URI = 'http://localhost:5000/api/auth/google/callback';
    env.GOOGLE_CLIENT_ID = 'test-client';
    env.GOOGLE_CLIENT_SECRET = 'test-secret';
    env.JWT_SECRET = 'test-cookie-signing-secret';
  };

  it('authorizes the canonical local backend callback and preserves the opener', async () => {
    configure();
    const response = await request(app).get('/api/auth/google/start').expect(302);
    expect(new URL(response.headers.location).searchParams.get('redirect_uri')).toBe(env.GOOGLE_REDIRECT_URI);
    expect(response.headers['cross-origin-opener-policy']).toBe('unsafe-none');
  });

  it('rejects a different callback origin in production', async () => {
    configure();
    env.NODE_ENV = 'production';
    const response = await request(app).get('/api/auth/google/start').expect(303);
    expect(response.headers.location).toBe('http://localhost:3000/api/auth/google/complete');
  });

  it('uses the exact Vercel callback origin in the production Google authorization request', async () => {
    configure();
    env.NODE_ENV = 'production';
    env.FRONTEND_URL = 'https://electrohub-commerce.vercel.app';
    env.GOOGLE_REDIRECT_URI = 'https://electrohub-commerce.vercel.app/api/auth/google/callback';
    const response = await request(app).get('/api/auth/google/start').expect(302);
    expect(new URL(response.headers.location).searchParams.get('redirect_uri')).toBe(env.GOOGLE_REDIRECT_URI);
  });

  it('rejects a production callback URI that does not match the configured frontend origin', async () => {
    configure();
    env.NODE_ENV = 'production';
    env.FRONTEND_URL = 'https://electrohub-commerce.vercel.app';
    env.GOOGLE_REDIRECT_URI = 'https://electrohub-api-0ub1.onrender.com/api/auth/google/callback';
    const response = await request(app).get('/api/auth/google/start').expect(303);
    expect(response.headers.location).toBe('https://electrohub-commerce.vercel.app/api/auth/google/complete');
  });

  it('returns a sanitized failure without state or cookies', async () => {
    configure();
    const response = await request(app).get('/api/auth/google/callback').expect(303);
    expect(response.headers.location).toBe('http://localhost:3000/api/auth/google/complete');
    expect(response.text).not.toMatch(/Prisma|GOOGLE_CLIENT_SECRET|stack trace/);
    expect(response.headers['cross-origin-opener-policy']).toBe('unsafe-none');
  });

  it('requires a signed completion cookie rather than trusting a status query', async () => {
    configure();
    const error = vi.spyOn(logger, 'error');
    const response = await request(app).get('/api/auth/google/complete?status=success').expect(200);
    expect(response.text).toContain('"status":"failure"');
    expect(error).toHaveBeenCalledWith('Google completion failed', expect.objectContaining({ operation: 'auth.google.complete.failed' }));
  });

  it('binds cancellation completion to the signed transaction channel', async () => {
    configure();
    const agent = request.agent(app);
    const channel = 'cdf18750-8cbd-4f96-bf6d-87c6a7267ae4';
    const start = await agent.get(`/api/auth/google/start?channel=${channel}`).expect(302);
    const state = new URL(start.headers.location).searchParams.get('state');
    await agent.get('/api/auth/google/callback').query({ state, error: 'access_denied' }).expect(303);
    const completion = await agent.get('/api/auth/google/complete').expect(200);
    expect(completion.text).toContain('"status":"cancelled"');
    expect(completion.text).toContain(`electrohub-google-${channel}`);
    const replay = await agent.get('/api/auth/google/complete').expect(200);
    expect(replay.text).toContain('"status":"failure"');
  });

  it('completes a valid callback through the registered route and issues the customer refresh cookie', async () => {
    configure();
    const correlationId = 'cdf18750-8cbd-4f96-bf6d-87c6a7267ae4';
    const diagnosticLog = vi.spyOn(logger, 'info');
    vi.spyOn(googleProvider, 'verifyCode').mockResolvedValue({
      sub: 'google-subject', email: 'customer@example.com', firstName: 'Google', lastName: 'Customer',
    });
    vi.spyOn(GoogleService.prototype, 'signIn').mockResolvedValue({
      accessToken: 'test-access-token', refreshToken: 'test-refresh-token', user: {} as never,
    } as never);

    const agent = request.agent(app);
    const start = await agent.get(`/api/auth/google/start?channel=${correlationId}&diagnostics=1`).expect(302);
    const callback = await agent.get('/api/auth/google/callback')
      .query({ state: new URL(start.headers.location).searchParams.get('state'), code: 'test-code' })
      .expect(303);
    expect(callback.headers.location).toBe('http://localhost:3000/api/auth/google/complete');
    expect(callback.headers['set-cookie'].some((cookie: string) => cookie.startsWith('electrohub_customer_refresh='))).toBe(true);

    const completion = await agent.get('/api/auth/google/complete').expect(200);
    expect(completion.text).toContain('"status":"success"');
    expect(completion.text).toContain(`"correlationId":"${correlationId}"`);
    expect(completion.text).toContain("stage:'completion_page_loaded'");
    expect(completion.text).not.toContain('test-code');
    const stages = diagnosticLog.mock.calls.map(([, fields]) => fields).filter(fields => fields?.stage);
    expect(stages.map(fields => fields?.stage)).toEqual(expect.arrayContaining([
      'transaction_cookie_issued', 'state_validation', 'provider_code_exchange_and_identity_validation',
      'account_lookup_and_session_creation', 'refresh_cookie_issuance', 'completion_cookie_validation',
    ]));
    expect(stages.every(fields => fields?.correlationId === correlationId)).toBe(true);
    expect(callback.headers['x-request-id']).toMatch(/^[a-f0-9-]{36}$/i);
  });
});
