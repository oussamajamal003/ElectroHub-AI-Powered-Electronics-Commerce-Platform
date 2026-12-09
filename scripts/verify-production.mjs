import { customerRefreshCookie } from './lib/production-smoke-auth.mjs';

const VERCEL_URL = (process.env.VERCEL_URL || 'https://electrohub-commerce.vercel.app').replace(/\/+$/, '');
const RENDER_URL = (process.env.RENDER_URL || 'https://electrohub-api-0ub1.onrender.com').replace(/\/+$/, '');
const CUSTOMER_SMOKE_EMAIL = process.env.CUSTOMER_SMOKE_EMAIL || '';
const CUSTOMER_SMOKE_PASSWORD = process.env.CUSTOMER_SMOKE_PASSWORD || '';

const REQUEST_TIMEOUT_MS = Number(process.env.SMOKE_TIMEOUT_MS || 20000);
const MAX_RETRIES = Number(process.env.SMOKE_MAX_RETRIES || 5);

const results = [];

function record(name, ok, detail) {
  results.push({ name, ok, detail });
  const icon = ok ? 'PASS' : 'FAIL';
  console.log(`[${icon}] ${name}: ${detail}`);
}

async function fetchWithRetry(url, options = {}, retries = MAX_RETRIES) {
  let lastError;
  for (let attempt = 1; attempt <= retries; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    try {
      const res = await fetch(url, { ...options, signal: controller.signal });
      clearTimeout(timer);
      // Retry on 502/503/504 which commonly indicate Render cold-start/wake-up
      if ((res.status === 502 || res.status === 503 || res.status === 504) && attempt < retries) {
        const delayMs = attempt * 5000;
        console.log(`  -> ${url} returned ${res.status} (attempt ${attempt}/${retries}), retrying in ${delayMs / 1000}s...`);
        await new Promise((r) => setTimeout(r, delayMs));
        continue;
      }
      return res;
    } catch (err) {
      clearTimeout(timer);
      lastError = err;
      if (attempt < retries) {
        const delayMs = attempt * 5000;
        console.log(`  -> ${url} failed (${err.name}: ${err.message}) (attempt ${attempt}/${retries}), retrying in ${delayMs / 1000}s...`);
        await new Promise((r) => setTimeout(r, delayMs));
      }
    }
  }
  throw lastError || new Error(`Failed to fetch ${url} after ${retries} attempts`);
}

async function run() {
  console.log(`Verifying production environment:`);
  console.log(`  Vercel: ${VERCEL_URL}`);
  console.log(`  Render: ${RENDER_URL}`);

  // 1. Render /health
  try {
    const res = await fetchWithRetry(`${RENDER_URL}/health`);
    const body = await res.json();
    const ok = res.status === 200 && body?.data?.status === 'healthy' && body?.data?.service === 'electrohub-backend';
    record('Render /health', ok, `HTTP ${res.status}, status=${body?.data?.status}`);
  } catch (err) {
    record('Render /health', false, err.message);
  }

  // 2. Render /health/ready (DB connectivity)
  try {
    const res = await fetchWithRetry(`${RENDER_URL}/health/ready`);
    const body = await res.json();
    const ok = res.status === 200 && body?.data?.status === 'ready' && body?.data?.database === 'connected';
    record('Render /health/ready', ok, `HTTP ${res.status}, database=${body?.data?.database || body?.error?.database}`);
  } catch (err) {
    record('Render /health/ready', false, err.message);
  }

  // 3. Render /api/products
  try {
    const res = await fetchWithRetry(`${RENDER_URL}/api/products`);
    const ct = res.headers.get('content-type') || '';
    const body = await res.json();
    const ok = res.status === 200 && ct.includes('application/json') && (Array.isArray(body?.data) || Array.isArray(body));
    record('Render /api/products', ok, `HTTP ${res.status}, content-type=${ct}`);
  } catch (err) {
    record('Render /api/products', false, err.message);
  }

  // 4. Vercel root /
  try {
    const res = await fetchWithRetry(`${VERCEL_URL}/`);
    const html = await res.text();
    const ct = res.headers.get('content-type') || '';
    const ok = res.status === 200 && ct.includes('text/html') && html.includes('<div id="root">');
    record('Vercel /', ok, `HTTP ${res.status}, content-type=${ct}`);
  } catch (err) {
    record('Vercel /', false, err.message);
  }

  // 5. Vercel SPA direct route /products
  try {
    const res = await fetchWithRetry(`${VERCEL_URL}/products`);
    const html = await res.text();
    const ok = res.status === 200 && html.includes('<div id="root">');
    record('Vercel SPA /products', ok, `HTTP ${res.status}`);
  } catch (err) {
    record('Vercel SPA /products', false, err.message);
  }

  // 6. Vercel /api/products rewrite
  try {
    const res = await fetchWithRetry(`${VERCEL_URL}/api/products`);
    const ct = res.headers.get('content-type') || '';
    const body = await res.json();
    const ok = res.status === 200 && ct.includes('application/json') && (Array.isArray(body?.data) || Array.isArray(body));
    record('Vercel /api/products rewrite', ok, `HTTP ${res.status}, content-type=${ct}`);
  } catch (err) {
    record('Vercel /api/products rewrite', false, err.message);
  }

  // 7. Vercel service worker asset /delivery-push-sw.js
  try {
    const res = await fetchWithRetry(`${VERCEL_URL}/delivery-push-sw.js`);
    const ct = res.headers.get('content-type') || '';
    const text = await res.text();
    const ok = res.status === 200 && (ct.includes('javascript') || ct.includes('ecmascript')) && text.length > 50;
    record('Vercel /delivery-push-sw.js', ok, `HTTP ${res.status}, bytes=${text.length}`);
  } catch (err) {
    record('Vercel /delivery-push-sw.js', false, err.message);
  }

  // 8. Cross-service CORS check
  try {
    const res = await fetchWithRetry(`${RENDER_URL}/api/products`, {
      method: 'OPTIONS',
      headers: {
        Origin: VERCEL_URL,
        'Access-Control-Request-Method': 'GET',
      },
    });
    const allowOrigin = res.headers.get('access-control-allow-origin') || '';
    const ok = (res.status === 200 || res.status === 204) && (allowOrigin === VERCEL_URL || allowOrigin === '*');
    record('Cross-service CORS', ok, `HTTP ${res.status}, access-control-allow-origin=${allowOrigin || 'missing'}`);
  } catch (err) {
    record('Cross-service CORS', false, err.message);
  }

  // 9. Push notification route availability (unauthenticated -> 401)
  try {
    const res = await fetchWithRetry(`${VERCEL_URL}/api/auth/customer/push`);
    const ok = res.status === 401;
    record('Push endpoint /api/auth/customer/push (auth gate)', ok, `HTTP ${res.status} (expected 401 when unauthenticated)`);
  } catch (err) {
    record('Push endpoint /api/auth/customer/push (auth gate)', false, err.message);
  }

  // 10. Optional authenticated customer push config check (no notification sent)
  if (CUSTOMER_SMOKE_EMAIL && CUSTOMER_SMOKE_PASSWORD) {
    try {
      const loginRes = await fetchWithRetry(`${VERCEL_URL}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: VERCEL_URL },
        body: JSON.stringify({ email: CUSTOMER_SMOKE_EMAIL, password: CUSTOMER_SMOKE_PASSWORD }),
      });
      if (loginRes.status !== 200) {
        record('Push VAPID config (authenticated customer)', false, `Customer login failed with HTTP ${loginRes.status}`);
      } else {
        const loginData = await loginRes.json();
        const token = loginData?.data?.accessToken || loginData?.accessToken;
        const customerCookie = customerRefreshCookie(loginRes.headers);
        if (!token || !customerCookie) {
          record('Push VAPID config (authenticated customer)', false, 'Customer login response omitted required session credentials');
        } else {
          const pushRes = await fetchWithRetry(`${VERCEL_URL}/api/auth/customer/push`, {
            headers: { Authorization: `Bearer ${token}`, Cookie: customerCookie },
          });
          const pushData = await pushRes.json();
          const d = pushData?.data;
          const ok = pushRes.status === 200 && d?.available === true && d?.availability === 'ready' && Boolean(d?.publicKey);
          record(
            'Push VAPID config (authenticated customer)',
            ok,
            `HTTP ${pushRes.status}, availability=${d?.availability}, issues=${JSON.stringify(d?.configurationIssues || [])}`
          );
        }
      }
    } catch (err) {
      record('Push VAPID config (authenticated customer)', false, err.message);
    }
  } else {
    console.log('[SKIP] Push VAPID config (authenticated customer): CUSTOMER_SMOKE_EMAIL/CUSTOMER_SMOKE_PASSWORD not set');
  }

  const failed = results.filter((r) => !r.ok);
  console.log(`\nSummary: ${results.length - failed.length}/${results.length} checks passed.`);
  if (failed.length > 0) {
    process.exit(1);
  }
}

run();
