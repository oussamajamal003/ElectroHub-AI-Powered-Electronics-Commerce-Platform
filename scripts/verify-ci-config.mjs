import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const errors = [];

function fail(msg) {
  errors.push(msg);
}

// 1. Validate vercel.json
const vercelPath = path.join(root, 'vercel.json');
if (!fs.existsSync(vercelPath)) {
  fail('Missing vercel.json at repository root');
} else {
  try {
    const vercel = JSON.parse(fs.readFileSync(vercelPath, 'utf8'));
    if (vercel.outputDirectory !== 'apps/frontend/dist') {
      fail(`vercel.json outputDirectory must be "apps/frontend/dist", got "${vercel.outputDirectory}"`);
    }
    if (vercel.git?.deploymentEnabled?.develop !== false) {
      fail('vercel.json must disable automatic develop Git deployments so production uses the verified prebuilt release workflow');
    }
    const rewrites = Array.isArray(vercel.rewrites) ? vercel.rewrites : [];
    const apiRoot = rewrites.find((r) => r.source === '/api');
    const apiWildcard = rewrites.find((r) => r.source === '/api/:path*');
    const spaFallback = rewrites.find((r) => r.source === '/(.*)');

    if (!apiRoot || apiRoot.destination !== 'https://electrohub-api-0ub1.onrender.com/api') {
      fail('vercel.json missing /api -> https://electrohub-api-0ub1.onrender.com/api rewrite');
    }
    if (!apiWildcard || apiWildcard.destination !== 'https://electrohub-api-0ub1.onrender.com/api/:path*') {
      fail('vercel.json missing /api/:path* -> https://electrohub-api-0ub1.onrender.com/api/:path* rewrite');
    }
    if (!spaFallback || spaFallback.destination !== '/index.html') {
      fail('vercel.json missing /(.*) -> /index.html SPA fallback rewrite');
    }
    const raw = JSON.stringify(vercel);
    if (/localhost|127\.0\.0\.1|0\.0\.0\.0/i.test(raw)) {
      fail('vercel.json must not contain localhost or loopback URLs');
    }
  } catch (err) {
    fail(`Invalid vercel.json: ${err.message}`);
  }
}

// 2. Validate render.yaml
const renderPath = path.join(root, 'render.yaml');
if (!fs.existsSync(renderPath)) {
  fail('Missing render.yaml at repository root');
} else {
  const renderRaw = fs.readFileSync(renderPath, 'utf8');
  if (!renderRaw.includes('healthCheckPath: /health/ready')) {
    fail('render.yaml must configure healthCheckPath: /health/ready');
  }
  if (!renderRaw.includes('https://electrohub-commerce.vercel.app')) {
    fail('render.yaml must reference https://electrohub-commerce.vercel.app');
  }
  if (/https?:\/\/(localhost|127\.0\.0\.1|0\.0\.0\.0)|localhost:/i.test(renderRaw)) {
    fail('render.yaml must not contain localhost or loopback URLs');
  }
}

// 3. Validate service worker asset exists
const swPath = path.join(root, 'apps/frontend/public/delivery-push-sw.js');
if (!fs.existsSync(swPath)) {
  fail('Missing apps/frontend/public/delivery-push-sw.js service worker asset');
}

if (errors.length > 0) {
  console.error('Deployment configuration validation failed:');
  for (const e of errors) console.error(`  - ${e}`);
  process.exit(1);
}

console.log('Deployment configuration validation passed (vercel.json, render.yaml, delivery-push-sw.js).');
