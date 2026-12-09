'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const {
  assertReleaseManifest,
  listFiles,
  sha256File,
} = require('./release-utils.cjs');

function sameFiles(expected, actual, prefix = '') {
  const normalize = (files) => new Map(files.map((file) => [`${prefix}${file.path}`, `${file.size}:${file.sha256}`]));
  const wanted = normalize(expected);
  const found = normalize(actual);
  if (wanted.size !== found.size) throw new Error('release static file count does not match the signed manifest');
  for (const [name, digest] of wanted) if (found.get(name) !== digest) throw new Error(`release static content mismatch: ${name}`);
}

function verifyReleaseArtifact({ manifest, archivePath, backendMetadataPath, outputDir, sourceSha, runId, runAttempt }) {
  assertReleaseManifest(manifest, { sourceSha, runId, runAttempt });
  if (sha256File(archivePath) !== manifest.artifacts.frontend.archiveSha256) throw new Error('frontend archive SHA-256 mismatch');
  const backend = JSON.parse(fs.readFileSync(backendMetadataPath, 'utf8'));
  if (backend.image !== manifest.artifacts.backend.image || backend.digest !== manifest.artifacts.backend.digest || backend.sourceSha !== manifest.source.sha || Number(backend.runId) !== manifest.workflow.runId || Number(backend.runAttempt) !== manifest.workflow.runAttempt) {
    throw new Error('backend image metadata differs from the signed release manifest');
  }
  const staticDir = path.join(outputDir, 'static');
  const configPath = path.join(outputDir, 'config.json');
  if (!fs.existsSync(configPath) || sha256File(configPath) !== manifest.artifacts.frontend.configSha256) throw new Error('Vercel Build Output API configuration differs from the signed release manifest');
  sameFiles(manifest.artifacts.frontend.files, listFiles(staticDir));

  const list = spawnSync('tar', ['-tzf', archivePath], { encoding: 'utf8', windowsHide: true });
  if (list.error || list.status !== 0) throw new Error('frontend release archive could not be listed safely');
  const verbose = spawnSync('tar', ['-tvzf', archivePath], { encoding: 'utf8', windowsHide: true });
  if (verbose.error || verbose.status !== 0) throw new Error('frontend release archive entry types could not be verified');
  const names = list.stdout.split(/\r?\n/).filter(Boolean);
  const types = verbose.stdout.split(/\r?\n/).filter(Boolean);
  if (names.length === 0 || names.length !== types.length || types.some((line) => !['-', 'd'].includes(line[0]))) throw new Error('frontend release archive contains no files or an unsupported entry type');
  const expectedFiles = new Set(['config.json', ...manifest.artifacts.frontend.files.map((file) => `static/${file.path}`)]);
  const expectedDirectories = new Set(['static']);
  for (const file of expectedFiles) {
    let parent = path.posix.dirname(file);
    while (parent !== '.' && parent !== '/') {
      expectedDirectories.add(parent);
      parent = path.posix.dirname(parent);
    }
  }
  const actualFiles = new Set();
  const actualDirectories = new Set();
  for (const entry of names) {
    const isDirectory = entry.endsWith('/');
    const name = isDirectory ? entry.slice(0, -1) : entry;
    if (!name || name.startsWith('/') || name.includes('\\') || name.split('/').some((part) => part === '..' || part === '.' || part === '')) throw new Error('frontend release archive contains an unsafe path');
    (isDirectory ? actualDirectories : actualFiles).add(name);
  }
  if (actualFiles.size !== expectedFiles.size || [...expectedFiles].some((name) => !actualFiles.has(name))) {
    const missing = [...expectedFiles].filter((name) => !actualFiles.has(name)).slice(0, 2);
    throw new Error(`frontend release archive files do not match the signed file manifest (actual=${actualFiles.size}, expected=${expectedFiles.size}, missing=${missing.join('|')}, firstActual=${[...actualFiles][0]})`);
  }
  if ([...actualDirectories].some((name) => !expectedDirectories.has(name)) || [...expectedDirectories].some((name) => !actualDirectories.has(name))) throw new Error('frontend release archive directories do not match the signed file manifest');

  const extracted = fs.mkdtempSync(path.join(os.tmpdir(), 'electrohub-release-'));
  try {
    const result = spawnSync('tar', ['-xzf', archivePath, '-C', extracted, '--no-same-owner', '--no-same-permissions'], { encoding: 'utf8', windowsHide: true });
    if (result.error || result.status !== 0) throw new Error('frontend release archive could not be extracted after path validation');
    sameFiles(manifest.artifacts.frontend.files, listFiles(path.join(extracted, 'static')));
    const archivedConfig = path.join(extracted, 'config.json');
    if (!fs.existsSync(archivedConfig) || sha256File(archivedConfig) !== manifest.artifacts.frontend.configSha256) throw new Error('frontend archive configuration differs from the signed artifact manifest');
  } finally {
    fs.rmSync(extracted, { recursive: true, force: true });
  }
  return true;
}

if (require.main === module) {
  const [manifestPath, archivePath, backendPath, outputDir] = process.argv.slice(2);
  if (!manifestPath || !archivePath || !backendPath || !outputDir) throw new Error('usage: node verify-release-artifact.cjs <manifest> <frontend-archive> <backend-image-metadata> <vercel-output>');
  verifyReleaseArtifact({
    manifest: JSON.parse(fs.readFileSync(manifestPath, 'utf8')),
    archivePath,
    backendMetadataPath: backendPath,
    outputDir,
    sourceSha: process.env.RELEASE_SOURCE_SHA,
    runId: process.env.GITHUB_RUN_ID,
    runAttempt: process.env.GITHUB_RUN_ATTEMPT,
  });
  console.log('Release bundle integrity verified against the exact source SHA and manifest.');
}

module.exports = { sameFiles, verifyReleaseArtifact };
