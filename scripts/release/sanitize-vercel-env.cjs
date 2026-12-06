'use strict';

const fs = require('node:fs');
const path = require('node:path');

const ALLOWED = new Set([
  'VITE_API_BASE_URL',
  'VITE_SOCKET_URL',
  'VITE_STRIPE_PUBLISHABLE_KEY',
  'VITE_IMAGE_SEARCH_ENABLED',
  'VITE_MAP_TILE_URL',
  'VITE_MAP_ATTRIBUTION',
]);
const BACKEND_ORIGIN = 'https://electrohub-api-0ub1.onrender.com';

function parseEnv(source) {
  const values = new Map();
  for (const [index, raw] of source.split(/\r?\n/).entries()) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const match = /^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)=(.*)$/.exec(line);
    if (!match) throw new Error(`invalid environment line ${index + 1}`);
    const [, key, encoded] = match;
    if (values.has(key)) throw new Error(`duplicate environment variable: ${key}`);
    let value = encoded.trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) value = value.slice(1, -1);
    else value = value.replace(/\s+#.*$/, '').trim();
    values.set(key, value);
  }
  return values;
}

function sanitizeEnvFile(filePath) {
  const original = parseEnv(fs.readFileSync(filePath, 'utf8'));
  const output = new Map([...original].filter(([key]) => ALLOWED.has(key)));
  const apiBase = output.get('VITE_API_BASE_URL') || '';
  if (apiBase !== '') throw new Error('production VITE_API_BASE_URL must remain empty for same-origin /api authentication');
  if (output.get('VITE_SOCKET_URL') !== BACKEND_ORIGIN) throw new Error('production VITE_SOCKET_URL does not match the verified Render API origin');
  const sanitized = [...output].sort(([a], [b]) => a.localeCompare(b, 'en')).map(([key, value]) => `${key}=${JSON.stringify(value)}`).join('\n') + '\n';
  fs.writeFileSync(filePath, sanitized, { mode: 0o600 });
  return [...output.keys()];
}

if (require.main === module) {
  const target = process.argv[2] || path.resolve('.vercel/.env.production.local');
  const keys = sanitizeEnvFile(target);
  console.log(`Sanitized Vercel build environment; allowed public keys: ${keys.join(', ')}`);
}

module.exports = { ALLOWED, parseEnv, sanitizeEnvFile };
