import { describe, expect, it } from 'vitest';
import { resolveApiUrl, resolveSocketUrl } from './deployment';

describe('production browser endpoint resolution', () => {
  it('keeps commerce API calls same-origin when the API base is unset', () => {
    expect(resolveApiUrl('/api/products', {})).toBe('/api/products');
    expect(resolveApiUrl('api/auth/customer/refresh', {})).toBe('/api/auth/customer/refresh');
  });

  it('uses the explicitly configured backend host for Socket.IO', () => {
    expect(resolveSocketUrl({ VITE_SOCKET_URL: 'https://electrohub-api-0ub1.onrender.com' }))
      .toBe('https://electrohub-api-0ub1.onrender.com');
  });

  it('does not fall back to the AI host or turn the same-origin API path into a socket host', () => {
    expect(resolveSocketUrl({})).toBeUndefined();
    expect(resolveSocketUrl({ VITE_API_BASE_URL: '/api' })).toBeUndefined();
  });
});
