'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { ALLOWED, parseEnv } = require('./sanitize-vercel-env.cjs');

const BACKEND_ORIGIN = 'https://electrohub-api-0ub1.onrender.com';
const ROOT = path.resolve(__dirname, '../..');

function fail(message) { throw new Error(message); }

function readAndRemovePulledEnv(root = ROOT) {
  const filePath = path.join(root, '.vercel/.env.production.local');
  if (!fs.existsSync(filePath)) fail('Vercel production environment file is missing after pull');
  let values;
  try {
    values = parseEnv(fs.readFileSync(filePath, 'utf8'));
  } finally {
    fs.rmSync(filePath, { force: true });
  }
  const allowed = Object.fromEntries([...values].filter(([key]) => ALLOWED.has(key)));
  if ((allowed.VITE_API_BASE_URL || '') !== '') fail('production VITE_API_BASE_URL must remain empty for same-origin authentication');
  if (allowed.VITE_SOCKET_URL !== BACKEND_ORIGIN) fail('production VITE_SOCKET_URL does not match the verified Render API origin');
  return allowed;
}

function buildFrontend(root = ROOT) {
  const allowed = readAndRemovePulledEnv(root);
  const command = process.platform === 'win32' ? 'npm.cmd' : 'npm';
  const env = {
    PATH: process.env.PATH || '',
    HOME: process.env.HOME || process.env.USERPROFILE || '',
    CI: '1',
    NODE_ENV: 'production',
    ...allowed,
  };
  const result = spawnSync(command, ['run', 'build', '--workspace=@electrohub/frontend'], {
    cwd: root,
    env,
    stdio: 'inherit',
    windowsHide: true,
  });
  if (result.error) fail(`frontend build could not start: ${result.error.message}`);
  if (result.status !== 0) fail(`frontend build failed with exit code ${result.status}`);

  const builtDir = path.join(root, 'apps/frontend/dist');
  const outputDir = path.join(root, '.vercel/output');
  const staticDir = path.join(outputDir, 'static');
  if (!fs.existsSync(path.join(builtDir, 'index.html'))) fail('frontend build did not produce index.html');
  fs.rmSync(outputDir, { recursive: true, force: true });
  fs.mkdirSync(staticDir, { recursive: true });
  fs.cpSync(builtDir, staticDir, { recursive: true, dereference: false, errorOnExist: true });
  const config = {
    version: 3,
    routes: [
      { src: '^/api$', dest: `${BACKEND_ORIGIN}/api` },
      { src: '^/api/(.*)$', dest: `${BACKEND_ORIGIN}/api/$1` },
      { handle: 'filesystem' },
      { src: '^/(.*)$', dest: '/index.html' },
    ],
  };
  fs.writeFileSync(path.join(outputDir, 'config.json'), `${JSON.stringify(config, null, 2)}\n`);
  return { outputDir, staticDir };
}

if (require.main === module) {
  try {
    const output = buildFrontend();
    console.log(`Prepared Vercel Build Output API v3 artifact at ${path.relative(process.cwd(), output.outputDir)}.`);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}

module.exports = { buildFrontend, readAndRemovePulledEnv };
