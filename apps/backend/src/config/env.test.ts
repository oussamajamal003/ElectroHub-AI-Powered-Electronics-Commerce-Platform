import { describe, it, expect } from 'vitest';
import { envSchema } from './env';

const baseProductionEnv = {
  NODE_ENV: 'production',
  PORT: '4000',
  DATABASE_URL: 'postgresql://user:pass@db.example.com:5432/electrohub',
  DIRECT_URL: 'postgresql://user:pass@db.example.com:5432/electrohub',
  JWT_SECRET: 'a'.repeat(32),
  JWT_REFRESH_SECRET: 'b'.repeat(32),
  OTP_HASH_SECRET: 'c'.repeat(32),
  FRONTEND_URL: 'https://electrohub.example.com',
  CORS_ALLOWED_ORIGINS: 'https://electrohub.example.com',
  AI_SERVICE_API_KEY: 'd'.repeat(32),
};

describe('envSchema production URL validation', () => {
  it('returns a Zod validation error instead of throwing ERR_INVALID_URL when GOOGLE_REDIRECT_URI is malformed', () => {
    const result = envSchema.safeParse({
      ...baseProductionEnv,
      GOOGLE_CLIENT_ID: 'google-client-id',
      GOOGLE_CLIENT_SECRET: 'google-client-secret',
      GOOGLE_REDIRECT_URI: 'not-a-valid-url',
    });

    expect(result.success).toBe(false);
    if (!result.success) {
      const paths = result.error.issues.map((issue: { path: PropertyKey[] }) => issue.path.join('.'));
      expect(paths).toContain('GOOGLE_REDIRECT_URI');
    }
  });

  it('accepts valid canonical production URLs including GOOGLE_REDIRECT_URI without URL errors', () => {
    const result = envSchema.safeParse({
      ...baseProductionEnv,
      GOOGLE_CLIENT_ID: 'google-client-id',
      GOOGLE_CLIENT_SECRET: 'google-client-secret',
      GOOGLE_REDIRECT_URI: 'https://electrohub.example.com/api/auth/google/callback',
    });

    if (!result.success) {
      const urlPaths = result.error.issues.map((issue: { path: PropertyKey[] }) => issue.path.join('.'));
      expect(urlPaths).not.toContain('GOOGLE_REDIRECT_URI');
      expect(urlPaths).not.toContain('FRONTEND_URL');
    }
  });
});
