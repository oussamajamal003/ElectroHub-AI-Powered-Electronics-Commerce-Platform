'use strict';

const { execFileSync } = require('node:child_process');

const BASE_SHA = 'f2398f298d17f4d96d9678a4341d5333a819f936';
const EXACT_ALLOWED = new Set([
  '.github/scripts/check-workflow-policy.cjs',
  '.github/workflows/release-vercel-render.yml',
  'PRE_COMMIT_AUDIT.md',
  'apps/backend/src/services/admin-team.service.ts',
  'apps/backend/src/services/__tests__/admin-team.service.test.ts',
  'apps/frontend/src/pages/admin/AdminForgotPasswordPage.tsx',
  'apps/frontend/src/pages/admin/AdminLoginPage.test.tsx',
  'apps/frontend/src/pages/admin/AdminLoginPage.tsx',
  'docs/09_Deployment/PRODUCTION_RELEASE_PROVENANCE.md',
  'docs/10_Operations/PRODUCTION_ADMIN_BOOTSTRAP.md',
  'scripts/validate-vercel-config.cjs',
  'scripts/verify-ci-config.mjs',
  'vercel.json',
]);

function changedPaths(sourceSha, root = process.cwd()) {
  return execFileSync('git', ['diff', '--name-only', '--no-renames', BASE_SHA, sourceSha], { cwd: root, encoding: 'utf8' })
    .split(/\r?\n/).filter(Boolean).sort();
}

function assertReleaseScopePaths(changed) {
  const invalid = changed.filter((file) => !EXACT_ALLOWED.has(file) && !/^scripts\/release\/[A-Za-z0-9._-]+\.cjs$/.test(file));
  if (invalid.length) throw new Error(`release candidate contains out-of-scope changes: ${invalid.join(', ')}`);
  if (!changed.includes('.github/workflows/release-vercel-render.yml') || !changed.includes('vercel.json')) throw new Error('release candidate is missing the exact-SHA workflow or Vercel Git-deploy gate');
  return changed;
}

function assertReleaseScope(sourceSha, root = process.cwd()) {
  if (!/^[a-f0-9]{40}$/.test(sourceSha || '')) throw new Error('release source SHA must be a full lowercase 40-character SHA');
  return assertReleaseScopePaths(changedPaths(sourceSha, root));
}

if (require.main === module) {
  const sourceSha = process.env.RELEASE_SOURCE_SHA;
  const paths = assertReleaseScope(sourceSha);
  console.log(`Release scope verified against ${BASE_SHA}: ${paths.length} reviewed files.`);
}

module.exports = { BASE_SHA, EXACT_ALLOWED, assertReleaseScope, assertReleaseScopePaths, changedPaths };
