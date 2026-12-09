'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const EXPECTED = Object.freeze({
  repository: 'oussamajamal003/ElectroHub-AI-Powered-Electronics-Commerce-Platform',
  repositoryId: '1329865493',
  repositoryOwnerId: '227265057',
  workflow: '.github/workflows/release-vercel-render.yml',
  frontendOrigin: 'https://electrohub-commerce.vercel.app',
  backendOrigin: 'https://electrohub-api-0ub1.onrender.com',
  vercelProjectId: 'prj_EcmFuyj2xoJm9QklbgQlEyHpETxA',
  renderServiceId: 'srv-dc60jg15efls73a37b90',
  renderOwnerId: 'tea-d8pqqt0js32c73900o7g',
  supabaseProjectRef: 'yepfgjehdstlxbpespun',
  image: 'ghcr.io/oussamajamal003/electrohub-backend',
  sourceRef: 'refs/heads/develop',
  issuer: 'https://token.actions.githubusercontent.com',
});

function fail(message) {
  throw new Error(message);
}

function sha256(value) {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function sha256File(filePath) {
  return sha256(fs.readFileSync(filePath));
}

function listFiles(root, prefix = '') {
  const absolute = path.resolve(root);
  const entries = fs.readdirSync(path.join(absolute, prefix), { withFileTypes: true })
    .sort((a, b) => a.name.localeCompare(b.name, 'en'));
  const files = [];
  for (const entry of entries) {
    const relative = path.posix.join(prefix.replaceAll('\\', '/'), entry.name);
    const target = path.join(absolute, ...relative.split('/'));
    const stat = fs.lstatSync(target);
    if (stat.isSymbolicLink()) fail(`symbolic link is not allowed in a release artifact: ${relative}`);
    if (entry.isDirectory()) files.push(...listFiles(absolute, relative));
    else if (entry.isFile()) files.push({ path: relative, size: stat.size, sha256: sha256File(target) });
    else fail(`unsupported filesystem entry in release artifact: ${relative}`);
  }
  return files;
}

function assertDigest(digest, label = 'digest') {
  if (typeof digest !== 'string' || !/^sha256:[a-f0-9]{64}$/.test(digest)) fail(`invalid ${label}`);
  return digest;
}

function assertReleaseManifest(manifest, expected = {}) {
  if (!manifest || manifest.schemaVersion !== 1) fail('unsupported release manifest schema');
  if (!/^[a-f0-9]{40}$/.test(manifest.source?.sha || '')) fail('release source SHA must be a full lowercase 40-character SHA');
  if (manifest.source.ref !== EXPECTED.sourceRef) fail('release source ref is not refs/heads/develop');
  if (manifest.repository?.name !== EXPECTED.repository || String(manifest.repository?.id) !== EXPECTED.repositoryId || String(manifest.repository?.ownerId) !== EXPECTED.repositoryOwnerId) {
    fail('release repository identity does not match the pinned repository IDs');
  }
  if (manifest.workflow?.path !== EXPECTED.workflow || manifest.workflow?.sha !== manifest.source.sha) fail('release workflow identity is not bound to the source SHA');
  if (!Number.isSafeInteger(manifest.workflow?.runId) || manifest.workflow.runId < 1 || manifest.workflow.runAttempt !== 1) fail('release workflow run identity is invalid or replayed');
  if (manifest.providers?.vercelProjectId !== EXPECTED.vercelProjectId || manifest.providers?.renderServiceId !== EXPECTED.renderServiceId || manifest.providers?.renderOwnerId !== EXPECTED.renderOwnerId || manifest.providers?.supabaseProjectRef !== EXPECTED.supabaseProjectRef) {
    fail('release provider identity does not match the pinned production resources');
  }
  if (manifest.providers?.frontendOrigin !== EXPECTED.frontendOrigin || manifest.providers?.backendOrigin !== EXPECTED.backendOrigin) fail('release origins do not match the verified production origins');
  if (manifest.artifacts?.backend?.image !== EXPECTED.image) fail('backend image name is not the pinned production package');
  assertDigest(manifest.artifacts?.backend?.digest, 'backend image digest');
  if (manifest.artifacts.backend.platform !== 'linux/amd64') fail('backend image platform must be linux/amd64');
  if (!/^[a-f0-9]{64}$/.test(manifest.artifacts?.frontend?.archiveSha256 || '')) fail('frontend archive digest is missing');
  if (!Array.isArray(manifest.artifacts?.frontend?.files) || manifest.artifacts.frontend.files.length === 0) fail('frontend file manifest is empty');
  if (new Set(manifest.artifacts.frontend.files.map((file) => file.path)).size !== manifest.artifacts.frontend.files.length) fail('frontend file manifest contains duplicate paths');
  for (const file of manifest.artifacts.frontend.files) {
    if (typeof file.path !== 'string' || !/^[A-Za-z0-9._/-]+$/.test(file.path) || file.path.startsWith('/') || file.path.includes('\\') || file.path.split('/').some((part) => part === '..' || part === '.' || part === '') || !/^[a-f0-9]{64}$/.test(file.sha256 || '') || !Number.isSafeInteger(file.size) || file.size < 0) fail('frontend file manifest contains an unsafe or invalid entry');
  }
  if (!manifest.materials || Object.keys(manifest.materials).length === 0 || Object.values(manifest.materials).some((digest) => !/^[a-f0-9]{64}$/.test(digest))) fail('source material digests are incomplete');
  if (expected.sourceSha && manifest.source.sha !== expected.sourceSha) fail('manifest source SHA differs from approved source SHA');
  if (expected.runId && manifest.workflow.runId !== Number(expected.runId)) fail('manifest run ID differs from current workflow run');
  if (expected.runAttempt && manifest.workflow.runAttempt !== Number(expected.runAttempt)) fail('manifest run attempt differs from current workflow attempt');
  return manifest;
}

function buildRenderImagePatch({ imagePath, registryCredentialId, ownerId }) {
  const match = /^ghcr\.io\/oussamajamal003\/electrohub-backend@sha256:[a-f0-9]{64}$/.test(imagePath || '');
  if (!match) fail('Render image must be pinned to the approved private GHCR image digest');
  if (ownerId !== EXPECTED.renderOwnerId) fail('Render owner ID does not match the existing production service');
  if (typeof registryCredentialId !== 'string' || registryCredentialId.length < 5) fail('a verified Render GHCR registry credential is required');
  return {
    image: { imagePath, ownerId, registryCredentialId },
    serviceDetails: { runtime: 'image' },
  };
}

function assertRenderImageService(service, imagePath, registryCredentialId) {
  if (service?.id !== EXPECTED.renderServiceId || service?.name !== 'electrohub-api' || service?.ownerId !== EXPECTED.renderOwnerId) fail('Render response changed the pinned service identity');
  const actualImagePath = service?.imagePath ?? service?.image?.imagePath;
  const actualCredentialId = service?.registryCredential?.id ?? service?.image?.registryCredentialId;
  if (service?.serviceDetails?.runtime !== 'image' || actualImagePath !== imagePath || actualCredentialId !== registryCredentialId) fail('Render did not retain the approved digest-pinned image configuration');
  if (service?.serviceDetails?.healthCheckPath !== '/health/ready' || service?.serviceDetails?.url !== EXPECTED.backendOrigin || service?.serviceDetails?.region !== 'singapore') fail('Render service health, origin, or region changed unexpectedly');
  return service;
}

function assertRenderLiveDeployment(deploy, imagePath) {
  if (deploy?.status !== 'live') fail(`Render digest-pinned deploy did not become live (status=${deploy?.status || 'unknown'})`);
  if (deploy?.image?.ref !== imagePath || !/^sha256:[a-f0-9]{64}$/.test(deploy?.image?.sha || '')) fail('Render live deployment does not report the exact approved image reference and a valid resolved image digest');
  return deploy;
}

function flattenDeploymentTree(tree) {
  if (!Array.isArray(tree)) fail('Vercel deployment file listing must be an array');
  const result = [];
  function visit(node, prefix = '') {
    if (!node || typeof node !== 'object' || typeof node.name !== 'string') fail('Vercel deployment file listing contains an invalid node');
    const relative = prefix ? `${prefix}/${node.name}` : node.name;
    if (relative.startsWith('/') || relative.split('/').includes('..')) fail('Vercel deployment file listing contains an unsafe path');
    if (node.type === 'directory' || Array.isArray(node.children)) {
      if (!Array.isArray(node.children)) fail(`Vercel directory has no children list: ${relative}`);
      for (const child of node.children) visit(child, relative);
      return;
    }
    if (node.type !== 'file' || typeof node.uid !== 'string') fail(`Vercel deployment file has no stable identity: ${relative}`);
    result.push({ path: relative, uid: node.uid });
  }
  for (const entry of tree) visit(entry);
  if (new Set(result.map((entry) => entry.path)).size !== result.length) fail('Vercel deployment contains duplicate file paths');
  return result.sort((a, b) => a.path.localeCompare(b.path, 'en'));
}

function compareStaticFiles(expectedFiles, actualFiles) {
  const expected = new Map(expectedFiles.map((file) => [file.path, file.sha256]));
  const actual = new Map(actualFiles.map((file) => [file.path, file.sha256]));
  if (expected.size !== actual.size) {
    const unexpected = [...actual.keys()].filter((filePath) => !expected.has(filePath)).slice(0, 5);
    const missing = [...expected.keys()].filter((filePath) => !actual.has(filePath)).slice(0, 5);
    fail(`Vercel deployed static file count differs from the attested artifact (expected=${expected.size}, actual=${actual.size}, unexpected=${unexpected.join('|') || 'none'}, missing=${missing.join('|') || 'none'})`);
  }
  for (const [filePath, digest] of expected) {
    if (actual.get(filePath) !== digest) fail(`Vercel deployed file differs from the attested artifact: ${filePath}`);
  }
  return true;
}

module.exports = {
  EXPECTED,
  assertDigest,
  assertReleaseManifest,
  assertRenderImageService,
  assertRenderLiveDeployment,
  buildRenderImagePatch,
  compareStaticFiles,
  flattenDeploymentTree,
  listFiles,
  sha256,
  sha256File,
};
