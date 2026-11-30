import { readFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const capturedConfigs: Array<Record<string, unknown>> = [];

vi.mock('./database-adapter.js', () => ({
  ObservablePrismaPg: class MockObservablePrismaPg {
    constructor(config: Record<string, unknown>) {
      capturedConfigs.push(config);
    }
  },
}));

vi.mock('@prisma/client', () => ({
  PrismaClient: class MockPrismaClient {
    $on() {}
  },
}));

vi.mock('../utils/logger.js', () => ({
  logSafely: vi.fn(),
}));

const PROD_POOLER_URL =
  'postgresql://postgres.yepfgjehdstlxbpespun:testpass@aws-0-ap-northeast-1.pooler.supabase.com:6543/postgres?pgbouncer=true&sslmode=require&connect_timeout=30';
const PROD_DIRECT_URL =
  'postgresql://postgres.yepfgjehdstlxbpespun:testpass@aws-0-ap-northeast-1.pooler.supabase.com:5432/postgres?sslmode=require&connect_timeout=30';

describe('prisma.ts production PostgreSQL TLS configuration', () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    capturedConfigs.length = 0;
    vi.resetModules();
    process.env = {
      ...originalEnv,
      NODE_ENV: 'production',
      ELECTROHUB_ENV_FILES: 'none',
      DATABASE_URL: PROD_POOLER_URL,
      DIRECT_URL: PROD_DIRECT_URL,
      JWT_SECRET: 'Uy#8vQmLpZ$2nXrT!wA3kDjF@eHsBcGq',
      OTP_HASH_SECRET: 'Mn$7bVsKpX!3rLdFe@cZwHqJuA#2NtGy',
      FRONTEND_URL: 'https://electrohub-commerce.vercel.app',
      BREVO_API_KEY: 'xkeysib-' + 'a'.repeat(60),
      BREVO_SENDER_EMAIL: 'noreply@electrohub.example.com',
    };
    delete process.env.DB_SSL_CA_CERT_PATH;
    delete process.env.GOOGLE_CLIENT_ID;
    delete process.env.GOOGLE_CLIENT_SECRET;
    delete process.env.GOOGLE_REDIRECT_URI;
  });

  afterEach(() => {
    process.env = { ...originalEnv };
  });

  it('strips sslmode from session pooler URL (port 5432) and applies bundled Supabase CA with rejectUnauthorized: true', async () => {
    process.env.DB_RUNTIME_URL_SOURCE = 'direct';
    await import('./prisma.js');

    expect(capturedConfigs).toHaveLength(1);
    const config = capturedConfigs[0]!;
    expect(String(config.connectionString)).not.toContain('sslmode=');
    expect(String(config.connectionString)).toContain(':5432/postgres');

    const expectedCa = readFileSync(path.resolve(__dirname, '../../prisma/supabase-ca.pem'), 'utf8');
    expect(config.ssl).toEqual({ ca: expectedCa, rejectUnauthorized: true });
  });

  it('strips sslmode and pgbouncer from transaction pooler URL (port 6543) when DB_RUNTIME_URL_SOURCE=database? Wait: database-target enforces session connection; direct is used in prod', async () => {
    // Even if DATABASE_URL has pgbouncer=true&sslmode=require, resolveDatabaseTargets + createClient
    // selects DIRECT_URL (port 5432) in production and strips sslmode/pgbouncer before passing to pg.
    delete process.env.DB_RUNTIME_URL_SOURCE;
    await import('./prisma.js');

    expect(capturedConfigs).toHaveLength(1);
    const config = capturedConfigs[0]!;
    expect(String(config.connectionString)).not.toContain('sslmode=');
    expect(String(config.connectionString)).not.toContain('pgbouncer=');
    const expectedCa = readFileSync(path.resolve(__dirname, '../../prisma/supabase-ca.pem'), 'utf8');
    expect(config.ssl).toEqual({ ca: expectedCa, rejectUnauthorized: true });
  });
});
