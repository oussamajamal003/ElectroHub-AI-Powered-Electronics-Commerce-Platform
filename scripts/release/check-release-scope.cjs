'use strict';

const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

// Application code, tests, and documentation evolve normally. Sensitive release
// controls are handled separately because changing them needs trusted PR review.
const PROTECTED_PATHS = [
  /^\.github\/workflows\//,
  /^\.github\/actions\//,
  /^\.github\/scripts\//,
  /^scripts\/release\//,
  /^scripts\/security-[A-Za-z0-9._-]+\.(?:cjs|mjs|js)$/,
  /^scripts\/(?:verify-ci-config|validate-vercel-config)\.(?:cjs|mjs)$/,
  /^vercel\.json$/,
  /^render\.ya?ml$/,
  /^\.dockerignore$/,
  /^(?:infra|terraform|deploy)\//,
  /^(?:package(?:-lock)?\.json|apps\/(?:frontend|backend)\/package\.json)$/,
  /^(?:\.github\/)?CODEOWNERS$/i,
  /^SECURITY\.md$/i,
  /(?:^|\/)(?:Dockerfile(?:\.[^/]*)?|docker-compose[^/]*\.ya?ml)$/i,
  /(?:^|\/)(?:\.env(?:\.[^/]*)?|.*\.(?:pem|key|p12|pfx))$/i,
  /(?:^|\/)(?:security|dependabot|codeql)[^/]*\.(?:ya?ml|json)$/i,
  /^\.npmrc$/,
];

function git(args, root) {
  return execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
}

function assertSha(value, label) {
  if (!/^[a-f0-9]{40}$/.test(value || '')) throw new Error(`${label} must be a full lowercase 40-character SHA`);
}

function changedPaths(baseSha, sourceSha, root = process.cwd()) {
  assertSha(baseSha, 'release base SHA');
  assertSha(sourceSha, 'release source SHA');
  // Require both commits to exist, and the base to be an ancestor of the candidate.
  git(['cat-file', '-e', `${baseSha}^{commit}`], root);
  git(['cat-file', '-e', `${sourceSha}^{commit}`], root);
  try {
    git(['merge-base', '--is-ancestor', baseSha, sourceSha], root);
  } catch {
    throw new Error('release base SHA is not an ancestor of the source SHA');
  }
  return git(['diff', '--name-only', '--no-renames', `${baseSha}...${sourceSha}`], root)
    .split(/\r?\n/).filter(Boolean).sort();
}

function protectedPaths(changed) {
  return changed.filter((file) => PROTECTED_PATHS.some((pattern) => pattern.test(file)));
}

function assertReleaseScopePaths(changed, { protectedChangesReviewed = false } = {}) {
  const protectedChanges = protectedPaths(changed);
  if (protectedChanges.length && !protectedChangesReviewed) {
    throw new Error(`protected release infrastructure requires a merged, sufficiently reviewed PR and successful exact-SHA CI: ${protectedChanges.join(', ')}`);
  }
  return changed;
}

function assertReleaseScope(baseSha, sourceSha, root = process.cwd(), options = {}) {
  for (const required of ['.github/workflows/release-vercel-render.yml', 'vercel.json']) {
    if (!fs.existsSync(path.join(root, required))) throw new Error(`required release control file is missing: ${required}`);
  }
  const changed = changedPaths(baseSha, sourceSha, root);
  return assertReleaseScopePaths(changed, options);
}

if (require.main === module) {
  const baseSha = process.env.RELEASE_BASE_SHA;
  const sourceSha = process.env.RELEASE_SOURCE_SHA;
  const reviewVerified = process.env.RELEASE_PROTECTED_REVIEW_VERIFIED === 'true';
  const paths = assertReleaseScope(baseSha, sourceSha, process.cwd(), { protectedChangesReviewed: reviewVerified });
  console.log(`Release change set verified: ${paths.length} files (${protectedPaths(paths).length} protected).`);
}

module.exports = { PROTECTED_PATHS, assertReleaseScope, assertReleaseScopePaths, changedPaths, protectedPaths };
