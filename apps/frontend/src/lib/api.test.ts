import { afterEach, describe, expect, it, vi } from 'vitest';
import { apiClient, ApiError, setAccessToken } from './api';
import { cachePolicy, createQueryClient, queryKeys, shouldRetry } from './query';
import { emptySearch } from '@/features/search/searchState';

afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); setAccessToken(null); });

function json(status: number, body: unknown, headers?: Record<string, string>) {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });
}

describe('central API client', () => {
  it('bypasses HTTP caches for private collections without disabling catalog caching', async () => {
    const fetchMock = vi.fn().mockImplementation(async () => json(200, { data: {} }));
    vi.stubGlobal('fetch', fetchMock);
    for (const path of ['/api/cart', '/api/wishlist', '/api/auth/me']) await apiClient(path);
    await apiClient('/api/products');
    expect(fetchMock.mock.calls.slice(0, 3).every(call => call[1].cache === 'no-store')).toBe(true);
    expect(fetchMock.mock.calls[3]?.[1]?.cache).toBeUndefined();
  });
  it('preserves structured 4xx errors and request ID', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(json(429,
      { error: { code: 'RATE_LIMITED', message: 'Too many requests.' } }, { 'x-request-id': 'req-1' })));
    await expect(apiClient('/api/auth/login')).rejects.toMatchObject({ status: 429, code: 'RATE_LIMITED',
      message: 'Too many requests.', requestId: 'req-1' });
  });
  it('keeps explicitly cookie-scoped authentication requests on the frontend origin', async () => {
    const fetchMock = vi.fn().mockResolvedValue(json(200, { ok: true }));
    vi.stubGlobal('fetch', fetchMock);
    await apiClient('/api/auth/google/link?flow=popup', { method: 'POST', data: { password: 'proof' }, sameOrigin: true });
    expect(fetchMock).toHaveBeenCalledWith('/api/auth/google/link?flow=popup', expect.objectContaining({ method: 'POST', credentials: 'include' }));
    expect(fetchMock.mock.calls[0]?.[1]).not.toHaveProperty('sameOrigin');
  });
  it('keeps production customer refreshes on the frontend origin by default', async () => {
    vi.stubEnv('PROD', true);
    const fetchMock = vi.fn().mockResolvedValue(json(200, { accessToken: 'replacement' }));
    vi.stubGlobal('fetch', fetchMock);
    await apiClient('/api/auth/customer/refresh', { method: 'POST' });
    expect(fetchMock).toHaveBeenCalledWith('/api/auth/customer/refresh', expect.objectContaining({ method: 'POST' }));
  });
  it('keeps administrator refreshes on the configured Render API origin', async () => {
    vi.stubEnv('PROD', true);
    vi.stubEnv('VITE_API_BASE_URL', 'https://api.example.com');
    const fetchMock = vi.fn().mockResolvedValue(json(200, { accessToken: 'admin-replacement' }));
    vi.stubGlobal('fetch', fetchMock);
    await apiClient('/api/auth/admin/refresh', { method: 'POST' });
    expect(fetchMock).toHaveBeenCalledWith('https://api.example.com/api/auth/admin/refresh', expect.objectContaining({ method: 'POST' }));
  });
  it('sanitizes unexpected and non-JSON failures', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(json(500, { error: 'Prisma secret path' }))
      .mockResolvedValueOnce(new Response('<html>proxy error</html>', { status: 502, headers: { 'content-type': 'text/html' } })));
    await expect(apiClient('/api/auth/login')).rejects.toMatchObject({ message: 'Something went wrong. Please try again later.' });
    await expect(apiClient('/api/auth/login')).rejects.toMatchObject({ message: 'Something went wrong. Please try again later.' });
  });
  it('returns undefined for an empty success and forwards cancellation', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 204 }));
    vi.stubGlobal('fetch', fetchMock);
    const controller = new AbortController();
    await expect(apiClient('/api/products', { signal: controller.signal })).resolves.toBeUndefined();
    expect(fetchMock.mock.calls[0]?.[1]?.signal).toBe(controller.signal);
  });
  it('treats an unauthenticated current-user response as an expected auth result', async () => {
    const fetchMock = vi.fn().mockResolvedValue(json(401, { error: 'Unauthenticated' }));
    vi.stubGlobal('fetch', fetchMock);
    const onExpired = vi.fn();
    window.addEventListener('electrohub:session-expired', onExpired);
    await expect(apiClient('/api/auth/me')).rejects.toMatchObject({ status: 401, message: 'Unauthenticated' });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(onExpired).not.toHaveBeenCalled();
    window.removeEventListener('electrohub:session-expired', onExpired);
  });
  it('shares one silent refresh across concurrent 401 requests and retries once', async () => {
    let refreshCalls = 0;
    const fetchMock = vi.fn().mockImplementation(async (url: string, options: RequestInit) => {
      if (url === '/api/auth/customer/refresh') { refreshCalls++; return json(200, { accessToken: 'replacement' }); }
      const headers = options.headers as Headers;
      return headers.get('Authorization') === 'Bearer replacement' ? json(200, { data: url }) : json(401, { error: 'Expired' });
    });
    vi.stubGlobal('fetch', fetchMock);
    const responses = await Promise.all([apiClient('/api/products'), apiClient('/api/categories')]);
    expect(responses).toHaveLength(2);
    expect(refreshCalls).toBe(1);
    expect(fetchMock).toHaveBeenCalledTimes(5);
  });
  it('a refresh that loses a concurrent rotation (409) retries with the cookie the winner set instead of signing the user out', async () => {
    vi.useFakeTimers();
    try {
      let refreshCalls = 0;
      const fetchMock = vi.fn().mockImplementation(async (url: string, options: RequestInit) => {
        if (url === '/api/auth/customer/refresh') {
          refreshCalls++;
          return refreshCalls < 3 ? json(409, { error: { code: 'REFRESH_ROTATION_IN_PROGRESS', message: 'Retry.' } }, { 'retry-after': '1' }) : json(200, { accessToken: 'winner-token' });
        }
        return (options.headers as Headers).get('Authorization') === 'Bearer winner-token' ? json(200, { data: url }) : json(401, { error: 'Expired' });
      });
      vi.stubGlobal('fetch', fetchMock);
      const onExpired = vi.fn();
      window.addEventListener('electrohub:session-expired', onExpired);
      const pending = apiClient('/api/products');
      await vi.advanceTimersByTimeAsync(900);
      expect(refreshCalls).toBe(1); // the first retry waits for the advertised Retry-After of one second, not the shorter built-in delay
      await vi.advanceTimersByTimeAsync(2_500);
      await expect(pending).resolves.toEqual({ data: '/api/products' });
      expect(refreshCalls).toBe(3);
      expect(onExpired).not.toHaveBeenCalled();
      window.removeEventListener('electrohub:session-expired', onExpired);
    } finally { vi.useRealTimers(); }
  });
  it('reuses the replacement token when an older request returns 401 after the shared refresh finishes', async () => {
    setAccessToken('expired');
    let release: ((response: Response) => void) | undefined;
    let refreshCalls = 0;
    vi.stubGlobal('fetch', vi.fn().mockImplementation(async (url: string, init: RequestInit) => {
      if (url === '/api/auth/customer/refresh') { refreshCalls++; return json(200, { accessToken: 'fresh' }); }
      if ((init.headers as Headers).get('Authorization') === 'Bearer fresh') return json(200, { data: url });
      if (url === '/api/slow') return new Promise<Response>(resolve => { release = resolve; });
      return json(401, { error: 'Expired' });
    }));
    const slow = apiClient('/api/slow');
    await expect(apiClient('/api/fast')).resolves.toEqual({ data: '/api/fast' });
    release?.(json(401, { error: 'Expired' }));
    await expect(slow).resolves.toEqual({ data: '/api/slow' });
    expect(refreshCalls).toBe(1);
  });
  it('does not refresh a revoked administrator session and retains the structured error', async () => {
    setAccessToken('revoked', 'admin');
    const fetchMock = vi.fn().mockResolvedValue(json(401, { error: { code: 'ADMIN_SESSION_INVALID', message: 'Sign in again.' } }));
    vi.stubGlobal('fetch', fetchMock);
    const expired = vi.fn();
    window.addEventListener('electrohub:session-expired', expired);
    try {
      await expect(apiClient('/api/admin/me/profile')).rejects.toMatchObject({ status: 401, code: 'ADMIN_SESSION_INVALID' });
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(expired).toHaveBeenCalledTimes(1);
      await apiClient('/api/public').catch(() => undefined);
      expect((fetchMock.mock.calls[1]?.[1]?.headers as Headers).has('Authorization')).toBe(false);
    } finally { window.removeEventListener('electrohub:session-expired', expired); }
  });
  it('stops retrying a 409 refresh after a bounded number of attempts and surfaces it without signing out', async () => {
    vi.useFakeTimers();
    try {
      const fetchMock = vi.fn().mockImplementation(async (url: string) => url === '/api/auth/customer/refresh'
        ? json(409, { error: { code: 'REFRESH_ROTATION_IN_PROGRESS', message: 'Retry.' } }) : json(401, { error: 'Expired' }));
      vi.stubGlobal('fetch', fetchMock);
      const onExpired = vi.fn();
      window.addEventListener('electrohub:session-expired', onExpired);
      const pending = apiClient('/api/products').catch((error: unknown) => error);
      await vi.advanceTimersByTimeAsync(9_000);
      expect(await pending).toBeInstanceOf(ApiError);
      expect(fetchMock.mock.calls.filter(([url]) => url === '/api/auth/customer/refresh')).toHaveLength(4); // first try plus three retries
      expect(onExpired).not.toHaveBeenCalled();
      window.removeEventListener('electrohub:session-expired', onExpired);
    } finally { vi.useRealTimers(); }
  });
  it('serializes refreshes across documents through an origin-wide lock so two documents never present one cookie at once', async () => {
    let tail: Promise<unknown> = Promise.resolve();
    const held: string[] = [];
    vi.stubGlobal('navigator', { locks: { request: (name: string, _options: unknown, callback: () => Promise<unknown>) => {
      held.push(name);
      const run = tail.then(callback);
      tail = run.catch(() => undefined);
      return run;
    } } });
    let inFlight = 0; let maxInFlight = 0; let calls = 0;
    vi.stubGlobal('fetch', vi.fn().mockImplementation(async (url: string) => {
      if (url !== '/api/auth/customer/refresh') return json(200, { ok: true });
      calls++; inFlight++; maxInFlight = Math.max(maxInFlight, inFlight);
      await new Promise(resolve => setTimeout(resolve, 5));
      inFlight--;
      return json(200, { accessToken: `t${calls}` });
    }));
    // Two separate "documents" each issue their own refresh (the in-memory single-flight cannot see across them).
    await Promise.all([apiClient('/api/auth/customer/refresh', { method: 'POST' }), apiClient('/api/auth/customer/refresh', { method: 'POST' })]);
    expect(calls).toBe(2);
    expect(maxInFlight).toBe(1);
    expect(held).toEqual(['electrohub:auth-refresh:customer', 'electrohub:auth-refresh:customer']);
  });
  it('falls back to an unlocked refresh when the lock wait times out so a wedged holder cannot block sign-in', async () => {
    vi.useFakeTimers();
    try {
      vi.stubGlobal('navigator', { locks: { request: (_name: string, options: { signal: AbortSignal }) => new Promise((_resolve, reject) => {
        options.signal.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
      }) } });
      const fetchMock = vi.fn().mockResolvedValue(json(200, { accessToken: 'ok' }));
      vi.stubGlobal('fetch', fetchMock);
      const pending = apiClient('/api/auth/customer/refresh', { method: 'POST' });
      await vi.advanceTimersByTimeAsync(8_100);
      await expect(pending).resolves.toEqual({ accessToken: 'ok' });
      expect(fetchMock).toHaveBeenCalledTimes(1);
    } finally { vi.useRealTimers(); }
  });
  it('sends refresh as keepalive so a navigation cannot cancel it and lose the rotated cookie, but not ordinary requests', async () => {
    const fetchMock = vi.fn().mockImplementation(async () => json(200, { accessToken: 'ok' }));
    vi.stubGlobal('fetch', fetchMock);
    await apiClient('/api/auth/customer/refresh', { method: 'POST' });
    await apiClient('/api/products');
    expect(fetchMock.mock.calls[0]?.[1]?.keepalive).toBe(true);
    expect(fetchMock.mock.calls[1]?.[1]?.keepalive).toBeUndefined();
  });
  it('shares a failed refresh, clears the token, and notifies AuthContext once', async () => {
    setAccessToken('old-sensitive-token');
    let releaseRefresh: ((response: Response) => void) | undefined;
    const fetchMock = vi.fn().mockImplementation((url: string, options: RequestInit) => {
      if (url === '/api/auth/customer/refresh') return new Promise<Response>(resolve => { releaseRefresh = resolve; });
      if (url === '/api/public') return Promise.resolve(json(200, { ok: true }));
      expect((options.headers as Headers).get('Authorization')).toBe('Bearer old-sensitive-token');
      return Promise.resolve(json(401, { error: 'Expired' }));
    });
    vi.stubGlobal('fetch', fetchMock);
    const onExpired = vi.fn();
    window.addEventListener('electrohub:session-expired', onExpired);
    const first = apiClient('/api/products');
    const second = apiClient('/api/categories');
    await vi.waitFor(() => expect(releaseRefresh).toBeDefined());
    expect(fetchMock.mock.calls.filter(([url]) => url === '/api/auth/customer/refresh')).toHaveLength(1);
    releaseRefresh?.(json(401, { error: 'No session' }));
    await expect(Promise.all([first, second])).rejects.toMatchObject({ status: 401 });
    expect(onExpired).toHaveBeenCalledTimes(1);
    await apiClient('/api/public');
    expect((fetchMock.mock.calls.at(-1)?.[1]?.headers as Headers).has('Authorization')).toBe(false);
    window.removeEventListener('electrohub:session-expired', onExpired);
  });
  it('preserves authentication on a transient refresh failure', async () => {
    setAccessToken('valid-token');
    const onExpired = vi.fn();
    window.addEventListener('electrohub:session-expired', onExpired);
    const fetchMock = vi.fn().mockImplementation(async (url: string, options: RequestInit) => {
      if (url === '/api/auth/customer/refresh') return json(503, { error: 'Unavailable' });
      if (url === '/api/protected') return json(401, { error: 'Expired access token' });
      expect((options.headers as Headers).get('Authorization')).toBe('Bearer valid-token');
      return json(200, { ok: true });
    });
    vi.stubGlobal('fetch', fetchMock);
    await expect(apiClient('/api/protected')).rejects.toMatchObject({ status: 503 });
    await expect(apiClient('/api/public')).resolves.toEqual({ ok: true });
    expect(onExpired).not.toHaveBeenCalled();
    window.removeEventListener('electrohub:session-expired', onExpired);
  });
  it('does not retry refresh when the one replay also returns 401', async () => {
    setAccessToken('old-token');
    let protectedCalls = 0; let refreshCalls = 0;
    const fetchMock = vi.fn().mockImplementation(async (url: string) => {
      if (url === '/api/auth/customer/refresh') { refreshCalls++; return json(200, { accessToken: 'new-token' }); }
      protectedCalls++; return json(401, { error: 'Still unauthorized' });
    });
    vi.stubGlobal('fetch', fetchMock);
    await expect(apiClient('/api/protected')).rejects.toMatchObject({ status: 401 });
    expect(protectedCalls).toBe(2);
    expect(refreshCalls).toBe(1);
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });
});


describe('query foundation', () => {
  it('uses committed search state and feature-scoped keys', () => {
    expect(queryKeys.search.products({ ...emptySearch, q: 'macbook', page: 2 })).toEqual(['search', 'products', 'q=macbook&page=2']);
    expect(queryKeys.categories.all).not.toEqual(queryKeys.brands.all);
  });
  it('retries transient failures once, never 4xx or aborts', () => {
    expect(shouldRetry(0, new ApiError(503, 'Unavailable'))).toBe(true);
    expect(shouldRetry(1, new ApiError(503, 'Unavailable'))).toBe(false);
    expect(shouldRetry(0, new ApiError(429, 'Slow down'))).toBe(false);
    expect(shouldRetry(0, new DOMException('Aborted', 'AbortError'))).toBe(false);
  });
  it('reuses a fresh query and keeps public cache bounded', async () => {
    const client = createQueryClient();
    const queryFn = vi.fn().mockResolvedValue({ data: ['product'] });
    const queryKey = queryKeys.products.list('page=1');
    await client.fetchQuery({ queryKey, queryFn, ...cachePolicy.products });
    await client.fetchQuery({ queryKey, queryFn, ...cachePolicy.products });
    expect(queryFn).toHaveBeenCalledTimes(1);
    expect(cachePolicy.suggestions.gcTime).toBeLessThan(cachePolicy.products.gcTime);
    client.clear();
    expect(client.getQueryData(queryKey)).toBeUndefined();
  });
});
