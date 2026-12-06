'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { EXPECTED, assertDigest, listFiles, sha256File } = require('./release-utils.cjs');

function required(name) {
  const value = process.env[name];
  if (!value) throw new Error(`missing required release input: ${name}`);
  return value;
}

function hashMaterials(root) {
  const fixed = [
    '.dockerignore',
    'apps/backend/Dockerfile',
    'apps/backend/package.json',
    'apps/backend/prisma/schema.prisma',
    'apps/frontend/package.json',
    'apps/frontend/vite.config.ts',
    'package.json',
    'package-lock.json',
    'vercel.json',
    '.github/workflows/release-vercel-render.yml',
    '.github/scripts/check-workflow-policy.cjs',
    'scripts/validate-vercel-config.cjs',
    'scripts/verify-ci-config.mjs',
    'docs/09_Deployment/PRODUCTION_RELEASE_PROVENANCE.md',
  ];
  const scriptsDir = path.join(root, 'scripts/release');
  const scripts = fs.readdirSync(scriptsDir).filter((name) => name.endsWith('.cjs')).sort().map((name) => `scripts/release/${name}`);
  const files = [...fixed, ...scripts];
  return Object.fromEntries(files.map((file) => {
    const fullPath = path.join(root, file);
    if (!fs.existsSync(fullPath) || !fs.statSync(fullPath).isFile()) throw new Error(`missing release source material: ${file}`);
    return [file, sha256File(fullPath)];
  }));
}

function createManifest(root = process.cwd()) {
  const sha = required('RELEASE_SOURCE_SHA');
  if (!/^[a-f0-9]{40}$/.test(sha)) throw new Error('RELEASE_SOURCE_SHA must be a full lowercase 40-character SHA');
  const runId = Number(required('GITHUB_RUN_ID'));
  const attempt = Number(required('GITHUB_RUN_ATTEMPT'));
  if (!Number.isSafeInteger(runId) || runId < 1 || attempt !== 1) throw new Error('workflow run must be a new first attempt');
  const auth = required('AUTHORIZATION_REFERENCE');
  if (!/^[A-Za-z0-9][A-Za-z0-9._/#:-]{5,127}$/.test(auth)) throw new Error('authorization reference must be a non-secret audit identifier');

  const archivePath = path.join(root, 'release-artifacts/frontend-output.tar.gz');
  const backendPath = path.join(root, 'release-artifacts/backend-image.json');
  const outputPath = path.join(root, '.vercel/output');
  const backend = JSON.parse(fs.readFileSync(backendPath, 'utf8'));
  const imageDigest = assertDigest(backend.digest, 'backend image digest');
  if (backend.sourceSha !== sha || Number(backend.runId) !== runId || Number(backend.runAttempt) !== attempt || backend.image !== EXPECTED.image) throw new Error('backend image metadata is not bound to this approved release run');
  const files = listFiles(path.join(outputPath, 'static'));
  if (files.length === 0) throw new Error('Vercel static output is empty');
  const configPath = path.join(outputPath, 'config.json');
  if (!fs.existsSync(configPath)) throw new Error('Vercel Build Output API config.json is missing');
  const outputConfig = JSON.parse(fs.readFileSync(configPath, 'utf8'));
  if (outputConfig.version !== 3 || !Array.isArray(outputConfig.routes)) throw new Error('unsupported Vercel Build Output API output');
  const frontendArchiveSha256 = sha256File(archivePath);

  const manifest = {
    schemaVersion: 1,
    releaseKey: `${sha}/${runId}/${attempt}`,
    createdAt: new Date().toISOString(),
    authorizationReference: auth,
    repository: { name: EXPECTED.repository, id: EXPECTED.repositoryId, ownerId: EXPECTED.repositoryOwnerId },
    source: { sha, ref: EXPECTED.sourceRef },
    workflow: {
      path: EXPECTED.workflow,
      sha,
      runId,
      runAttempt: attempt,
      runUrl: `https://github.com/${EXPECTED.repository}/actions/runs/${runId}/attempts/${attempt}`,
    },
    providers: {
      vercelProjectId: EXPECTED.vercelProjectId,
      frontendOrigin: EXPECTED.frontendOrigin,
      renderServiceId: EXPECTED.renderServiceId,
      renderOwnerId: EXPECTED.renderOwnerId,
      backendOrigin: EXPECTED.backendOrigin,
      supabaseProjectRef: EXPECTED.supabaseProjectRef,
    },
    artifacts: {
      frontend: {
        archiveSha256: frontendArchiveSha256,
        configSha256: sha256File(configPath),
        files,
      },
      backend: { image: EXPECTED.image, digest: imageDigest, platform: 'linux/amd64' },
    },
    materials: hashMaterials(root),
  };
  const destination = path.join(root, 'release-artifacts/release-manifest.json');
  fs.writeFileSync(destination, `${JSON.stringify(manifest, null, 2)}\n`, { mode: 0o600 });
  return manifest;
}

if (require.main === module) {
  const manifest = createManifest();
  console.log(`Prepared release manifest for ${manifest.source.sha} (${manifest.workflow.runId}/${manifest.workflow.runAttempt}).`);
}

module.exports = { createManifest, hashMaterials };
