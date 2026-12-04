import { describe, expect, it } from 'vitest';
import { resolveCustomerEmailOrigin } from '../customer-origin.js';

const PRODUCTION = 'https://electrohub-commerce.vercel.app';

describe('customer email origin', () => {
  it('always uses the canonical Vercel origin in production', () => {
    expect(resolveCustomerEmailOrigin({
      NODE_ENV: 'production',
      COMMERCE_EMAIL_ORIGIN: 'http://localhost:3000',
      FRONTEND_URL: 'https://wrong.example',
    })).toBe(PRODUCTION);
  });

  it('preserves configured loopback origins outside production', () => {
    expect(resolveCustomerEmailOrigin({
      NODE_ENV: 'development',
      COMMERCE_EMAIL_ORIGIN: 'http://localhost:5173',
      FRONTEND_URL: 'http://localhost:3000',
    })).toBe('http://localhost:5173');
  });

  it('rejects credentials, paths, hashes and non-HTTPS remote origins outside production', () => {
    expect(resolveCustomerEmailOrigin({ NODE_ENV: 'development', COMMERCE_EMAIL_ORIGIN: 'https://user:pw@example.com' })).toBeNull();
    expect(resolveCustomerEmailOrigin({ NODE_ENV: 'development', COMMERCE_EMAIL_ORIGIN: 'https://example.com/path' })).toBeNull();
    expect(resolveCustomerEmailOrigin({ NODE_ENV: 'development', COMMERCE_EMAIL_ORIGIN: 'http://example.com' })).toBeNull();
  });
});
