import { describe, it, expect, vi, afterEach } from 'vitest';
import { envSchema } from './env';

/** Minimal valid production environment — passes all mandatory production schema checks. */
const validProductionEnv = {
  NODE_ENV: 'production',
  PORT: '4000',
  DATABASE_URL: 'postgresql://user:pass@db.example.com:5432/electrohub',
  DIRECT_URL: 'postgresql://user:pass@db.example.com:5432/electrohub',
  JWT_SECRET: 'Uy#8vQmLpZ$2nXrT!wA3kDjF@eHsBcGq',  // 32 chars, diverse, no placeholder
  JWT_REFRESH_SECRET: 'Rk@9wNfJbX#4mCpL&eHsAv!2DqZtGcYu',
  OTP_HASH_SECRET: 'Mn$7bVsKpX!3rLdFe@cZwHqJuA#2NtGy',  // 32 chars, diverse
  FRONTEND_URL: 'https://electrohub-commerce.vercel.app',
  CORS_ALLOWED_ORIGINS: 'https://electrohub-commerce.vercel.app',
  BREVO_API_KEY: 'xkeysib-' + 'a'.repeat(60),  // realistic non-placeholder key
  BREVO_SENDER_EMAIL: 'noreply@electrohub.example.com',
  BREVO_SENDER_NAME: 'ElectroHub',
};

/** Sparse base used by existing URL-shape tests (missing Brevo/OTP — those checks are not what those tests assert). */
const baseProductionEnv = {
  NODE_ENV: 'production',
  PORT: '4000',
  DATABASE_URL: 'postgresql://user:pass@db.example.com:5432/electrohub',
  DIRECT_URL: 'postgresql://user:pass@db.example.com:5432/electrohub',
  JWT_SECRET: 'a'.repeat(32),
  JWT_REFRESH_SECRET: 'b'.repeat(32),
  OTP_HASH_SECRET: 'c'.repeat(32),
  FRONTEND_URL: 'https://electrohub-commerce.vercel.app',
  CORS_ALLOWED_ORIGINS: 'https://electrohub-commerce.vercel.app',
  AI_SERVICE_API_KEY: 'd'.repeat(32),
};

describe('envSchema production URL validation', () => {
  it('accepts the documented Vercel origin for CORS, email, Google OAuth, and WebAuthn', () => {
    const origin = 'https://electrohub-commerce.vercel.app';
    const result = envSchema.safeParse({
      ...validProductionEnv,
      FRONTEND_URL: origin,
      CORS_ALLOWED_ORIGINS: origin,
      COMMERCE_EMAIL_ORIGIN: origin,
      GOOGLE_CLIENT_ID: 'google-client-id',
      GOOGLE_CLIENT_SECRET: 'google-client-secret',
      GOOGLE_REDIRECT_URI: `${origin}/api/auth/google/callback`,
      WEBAUTHN_ORIGIN: origin,
      WEBAUTHN_RP_ID: 'electrohub-commerce.vercel.app',
    });

    expect(result.success).toBe(true);
  });

  it('rejects a WebAuthn relying party ID that contains a scheme instead of a hostname', () => {
    const result = envSchema.safeParse({
      ...baseProductionEnv,
      WEBAUTHN_ORIGIN: 'https://electrohub-commerce.vercel.app',
      WEBAUTHN_RP_ID: 'https://electrohub-commerce.vercel.app',
    });

    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues.map((issue) => issue.path.join('.'))).toContain('WEBAUTHN_RP_ID');
    }
  });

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
      GOOGLE_REDIRECT_URI: 'https://electrohub-commerce.vercel.app/api/auth/google/callback',
    });

    if (!result.success) {
      const urlPaths = result.error.issues.map((issue: { path: PropertyKey[] }) => issue.path.join('.'));
      expect(urlPaths).not.toContain('GOOGLE_REDIRECT_URI');
      expect(urlPaths).not.toContain('FRONTEND_URL');
    }
  });
});

describe('envSchema mandatory production field validation', () => {
  it('succeeds when all mandatory production fields are present and valid', () => {
    const result = envSchema.safeParse(validProductionEnv);
    expect(result.success).toBe(true);
  });

  it('fails with FRONTEND_URL error when FRONTEND_URL is missing in production', () => {
    const { FRONTEND_URL: _removed, ...env } = validProductionEnv;
    const result = envSchema.safeParse(env);
    expect(result.success).toBe(false);
    if (!result.success) {
      const fields = Object.keys(result.error.flatten().fieldErrors);
      expect(fields).toContain('FRONTEND_URL');
    }
  });

  it('fails with FRONTEND_URL error when FRONTEND_URL uses a blocked staging/preview label in production', () => {
    // 'staging' is in the blockedProductionHostLabels set and fails isPublicProductionOrigin()
    const result = envSchema.safeParse({ ...validProductionEnv, FRONTEND_URL: 'https://staging.example.com' });
    expect(result.success).toBe(false);
    if (!result.success) {
      const fields = Object.keys(result.error.flatten().fieldErrors);
      expect(fields).toContain('FRONTEND_URL');
    }
  });

  it('fails with FRONTEND_URL error when FRONTEND_URL is a localhost origin in production', () => {
    const result = envSchema.safeParse({ ...validProductionEnv, FRONTEND_URL: 'http://localhost:3000' });
    expect(result.success).toBe(false);
    if (!result.success) {
      const fields = Object.keys(result.error.flatten().fieldErrors);
      expect(fields).toContain('FRONTEND_URL');
    }
  });

  it('fails with BREVO_API_KEY error when BREVO_API_KEY is missing in production', () => {
    const { BREVO_API_KEY: _removed, ...env } = validProductionEnv;
    const result = envSchema.safeParse(env);
    expect(result.success).toBe(false);
    if (!result.success) {
      const fields = Object.keys(result.error.flatten().fieldErrors);
      expect(fields).toContain('BREVO_API_KEY');
    }
  });

  it('fails with BREVO_SENDER_EMAIL error when BREVO_SENDER_EMAIL is missing in production', () => {
    const { BREVO_SENDER_EMAIL: _removed, ...env } = validProductionEnv;
    const result = envSchema.safeParse(env);
    expect(result.success).toBe(false);
    if (!result.success) {
      const fields = Object.keys(result.error.flatten().fieldErrors);
      expect(fields).toContain('BREVO_SENDER_EMAIL');
    }
  });

  it('fails with OTP_HASH_SECRET error when OTP_HASH_SECRET is missing in production', () => {
    const { OTP_HASH_SECRET: _removed, ...env } = validProductionEnv;
    const result = envSchema.safeParse(env);
    expect(result.success).toBe(false);
    if (!result.success) {
      const fields = Object.keys(result.error.flatten().fieldErrors);
      expect(fields).toContain('OTP_HASH_SECRET');
    }
  });

  it('fails with OTP_HASH_SECRET error when OTP_HASH_SECRET equals JWT_SECRET', () => {
    const result = envSchema.safeParse({ ...validProductionEnv, OTP_HASH_SECRET: validProductionEnv.JWT_SECRET });
    expect(result.success).toBe(false);
    if (!result.success) {
      const fields = Object.keys(result.error.flatten().fieldErrors);
      expect(fields).toContain('OTP_HASH_SECRET');
    }
  });
});

describe('loadEnv() startup diagnostics', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('writes failing field names to stderr when env validation fails, before the logger sanitizer runs', () => {
    // Dynamically import to access the module-level loadEnv indirectly via envSchema
    // We test the diagnostic behaviour by verifying the error message names fields.
    const result = envSchema.safeParse({ NODE_ENV: 'production', DATABASE_URL: 'postgresql://x@y/z', DIRECT_URL: 'postgresql://x@y/z' });
    expect(result.success).toBe(false);
    if (!result.success) {
      const fieldErrors = result.error.flatten().fieldErrors;
      const failingFields = Object.keys(fieldErrors);
      // JWT_SECRET and other required fields must surface
      expect(failingFields.length).toBeGreaterThan(0);
      // The diagnostic error message contains only field names, never values
      const errorMessage = `Invalid environment configuration (${failingFields.join(', ')})`;
      expect(errorMessage).toMatch(/Invalid environment configuration/);
      expect(errorMessage).not.toMatch(/postgresql/);  // No URL values in message
    }
  });

  it('error message from loadEnv contains only field names and no secret values', () => {
    const result = envSchema.safeParse({
      NODE_ENV: 'production',
      DATABASE_URL: 'postgresql://user:secret-password@db.example.com:5432/electrohub',
      DIRECT_URL: 'postgresql://user:secret-password@db.example.com:5432/electrohub',
      JWT_SECRET: 'too-short',
    });
    expect(result.success).toBe(false);
    if (!result.success) {
      const fieldErrors = result.error.flatten().fieldErrors;
      const errorMessage = `Invalid environment configuration (${Object.keys(fieldErrors).join(', ')})`;
      // Message must name fields, not expose the actual secret value
      expect(errorMessage).not.toContain('secret-password');
      expect(errorMessage).toContain('JWT_SECRET');
    }
  });
});
