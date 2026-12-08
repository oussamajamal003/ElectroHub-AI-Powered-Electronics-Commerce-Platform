import test from 'node:test';
import assert from 'node:assert/strict';
import { customerRefreshCookie } from './lib/production-smoke-auth.mjs';

test('customerRefreshCookie extracts only the customer refresh cookie', () => {
  const headers = {
    getSetCookie: () => [
      'electrohub_refresh=; Path=/api/auth; Max-Age=0',
      'electrohub_customer_refresh=customer.fixture; Path=/api/auth/customer; HttpOnly; Secure; SameSite=None',
      'electrohub_admin_refresh=admin.fixture; Path=/api/auth/admin; HttpOnly; Secure; SameSite=None',
    ],
    get: () => null,
  };

  assert.equal(customerRefreshCookie(headers), 'electrohub_customer_refresh=customer.fixture');
});

test('customerRefreshCookie supports a single Set-Cookie header fallback', () => {
  const headers = {
    getSetCookie: undefined,
    get: (name) => name === 'set-cookie' ? 'electrohub_customer_refresh=customer.fixture; Path=/api/auth/customer' : null,
  };

  assert.equal(customerRefreshCookie(headers), 'electrohub_customer_refresh=customer.fixture');
});

test('customerRefreshCookie fails closed when the customer session cookie is missing or empty', () => {
  assert.equal(customerRefreshCookie({ getSetCookie: () => [], get: () => null }), null);
  assert.equal(customerRefreshCookie({ getSetCookie: () => ['electrohub_customer_refresh=; Path=/'], get: () => null }), null);
});
