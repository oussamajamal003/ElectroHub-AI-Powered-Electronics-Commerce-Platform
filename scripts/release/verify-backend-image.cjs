'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const { EXPECTED, assertDigest } = require('./release-utils.cjs');

function verifyBackendImage({ rawManifestPath, metadataPath, sourceSha, runId, runAttempt }) {
  const metadata = JSON.parse(fs.readFileSync(metadataPath, 'utf8'));
  if (metadata.image !== EXPECTED.image || metadata.platform !== 'linux/amd64') throw new Error('backend image metadata has an unexpected package or platform');
  if (metadata.sourceSha !== sourceSha || Number(metadata.runId) !== Number(runId) || Number(metadata.runAttempt) !== Number(runAttempt) || Number(runAttempt) !== 1) {
    throw new Error('backend image metadata is stale or bound to a different source SHA or workflow run');
  }
  const expectedDigest = assertDigest(metadata.digest, 'backend image digest');
  const raw = fs.readFileSync(rawManifestPath);
  const actualDigest = `sha256:${crypto.createHash('sha256').update(raw).digest('hex')}`;
  if (actualDigest !== expectedDigest) throw new Error('registry manifest bytes do not match the build-published OCI digest');
  const manifest = JSON.parse(raw.toString('utf8'));
  if (!Array.isArray(manifest.manifests)) throw new Error('backend release image must expose a verifiable OCI image index');
  const amd64 = manifest.manifests.filter((entry) => entry?.platform?.os === 'linux' && entry?.platform?.architecture === 'amd64');
  if (amd64.length !== 1) throw new Error('backend OCI index must contain exactly one linux/amd64 image manifest');
  return { digest: actualDigest, image: metadata.image, platform: metadata.platform };
}

if (require.main === module) {
  const [rawManifestPath, metadataPath] = process.argv.slice(2);
  if (!rawManifestPath || !metadataPath) throw new Error('usage: node verify-backend-image.cjs <registry-manifest.json> <backend-image.json>');
  const result = verifyBackendImage({ rawManifestPath, metadataPath, sourceSha: process.env.RELEASE_SOURCE_SHA, runId: process.env.GITHUB_RUN_ID, runAttempt: process.env.GITHUB_RUN_ATTEMPT });
  console.log(`Published backend OCI digest verified for ${result.platform}.`);
}

module.exports = { verifyBackendImage };
