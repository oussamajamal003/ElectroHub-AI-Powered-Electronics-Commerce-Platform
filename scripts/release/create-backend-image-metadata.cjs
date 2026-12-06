'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { EXPECTED, assertDigest } = require('./release-utils.cjs');

function createBackendImageMetadata({ buildMetadataPath, outputPath, sourceSha, runId, runAttempt, image = EXPECTED.image }) {
  if (!/^[a-f0-9]{40}$/.test(sourceSha || '') || !Number.isSafeInteger(Number(runId)) || Number(runId) < 1 || Number(runAttempt) !== 1) {
    throw new Error('backend image metadata requires the exact source SHA and a first-attempt workflow run');
  }
  if (image !== EXPECTED.image) throw new Error('backend image package differs from the pinned production package');
  const build = JSON.parse(fs.readFileSync(buildMetadataPath, 'utf8'));
  const digest = assertDigest(build['containerimage.digest'], 'published backend image digest');
  const metadata = { schemaVersion: 1, image, digest, platform: 'linux/amd64', sourceSha, runId: Number(runId), runAttempt: Number(runAttempt) };
  fs.mkdirSync(path.dirname(outputPath), { recursive: true });
  fs.writeFileSync(outputPath, `${JSON.stringify(metadata, null, 2)}\n`, { mode: 0o600 });
  return metadata;
}

if (require.main === module) {
  const [buildMetadataPath, outputPath] = process.argv.slice(2);
  if (!buildMetadataPath || !outputPath) throw new Error('usage: node create-backend-image-metadata.cjs <buildx-metadata.json> <backend-image.json>');
  const result = createBackendImageMetadata({ buildMetadataPath, outputPath, sourceSha: process.env.RELEASE_SOURCE_SHA, runId: process.env.GITHUB_RUN_ID, runAttempt: process.env.GITHUB_RUN_ATTEMPT });
  console.log(`Recorded backend image digest for ${result.sourceSha} (${result.runId}/${result.runAttempt}).`);
}

module.exports = { createBackendImageMetadata };
