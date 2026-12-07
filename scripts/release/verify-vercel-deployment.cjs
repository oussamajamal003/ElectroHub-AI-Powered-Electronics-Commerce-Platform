'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const { EXPECTED, assertReleaseManifest, compareStaticFiles, flattenDeploymentTree } = require('./release-utils.cjs');

function fail(message) { throw new Error(message); }

function verifyDeploymentFiles(manifest, actualFiles) {
  const configPaths = new Set(['config.json', 'src/.vercel/output/config.json']);
  const configFiles = actualFiles.filter((file) => configPaths.has(file.path));
  if (configFiles.length > 1) fail('Vercel deployment contains duplicate Build Output API configuration files');
  if (configFiles.length === 1 && configFiles[0].sha256 !== manifest.artifacts.frontend.configSha256) {
    fail('Vercel deployment Build Output API configuration differs from the attested artifact');
  }
  const staticPrefix = 'src/.vercel/output/static/';
  const staticFiles = actualFiles
    .filter((file) => !configPaths.has(file.path))
    .map((file) => file.path.startsWith(staticPrefix)
      ? { ...file, path: file.path.slice(staticPrefix.length) }
      : file);
  compareStaticFiles(manifest.artifacts.frontend.files, staticFiles);
  return staticFiles.length;
}

async function requestJson(url, token) {
  const response = await fetch(url, { headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' } });
  if (!response.ok) throw new Error(`Vercel API request failed with HTTP ${response.status}`);
  return response.json();
}

async function verifyVercelDeployment({ deploymentId, token, teamId, manifest }) {
  assertReleaseManifest(manifest);
  const query = new URLSearchParams({ teamId });
  const encodedId = encodeURIComponent(deploymentId);
  const deployment = await requestJson(`https://api.vercel.com/v13/deployments/${encodedId}?${query}`, token);
  const expectedMeta = {
    release_source_sha: manifest.source.sha,
    release_manifest_sha256: manifest.sha256,
    release_frontend_archive_sha256: manifest.artifacts.frontend.archiveSha256,
    release_backend_image_digest: manifest.artifacts.backend.digest,
    release_run_id: String(manifest.workflow.runId),
    release_run_attempt: '1',
  };
  if (deployment.projectId !== EXPECTED.vercelProjectId || deployment.target !== 'production' || deployment.readyState !== 'READY') fail('Vercel deployment is not READY in the pinned production project');
  for (const [key, expected] of Object.entries(expectedMeta)) if (deployment.meta?.[key] !== expected) fail(`Vercel deployment metadata mismatch: ${key}`);

  if (!Array.isArray(deployment.alias) || !deployment.alias.includes(new URL(EXPECTED.frontendOrigin).hostname)) fail('Vercel production deployment is not assigned the verified canonical frontend hostname');
  const verifiedId = encodeURIComponent(deployment.id);
  const tree = await requestJson(`https://api.vercel.com/v6/deployments/${verifiedId}/files?${query}`, token);
  const entries = flattenDeploymentTree(tree);
  const actualFiles = [];
  for (let offset = 0; offset < entries.length; offset += 8) {
    const batch = entries.slice(offset, offset + 8);
    const contents = await Promise.all(batch.map(async (entry) => {
      const fileQuery = new URLSearchParams({ teamId });
      const response = await requestJson(`https://api.vercel.com/v8/deployments/${verifiedId}/files/${encodeURIComponent(entry.uid)}?${fileQuery}`, token);
      if (typeof response.data !== 'string') fail(`Vercel did not return base64 file content for ${entry.path}`);
      const bytes = Buffer.from(response.data, 'base64');
      if (bytes.toString('base64').replace(/=+$/, '') !== response.data.replace(/=+$/, '')) fail(`Vercel returned malformed base64 file content for ${entry.path}`);
      return { path: entry.path, sha256: crypto.createHash('sha256').update(bytes).digest('hex') };
    }));
    actualFiles.push(...contents);
  }
  const fileCount = verifyDeploymentFiles(manifest, actualFiles);
  return { deploymentId: deployment.id, url: deployment.url, fileCount, projectId: deployment.projectId, readyState: deployment.readyState };
}

if (require.main === module) {
  const deploymentId = process.env.VERCEL_DEPLOYMENT_ID;
  const token = process.env.VERCEL_TOKEN;
  const teamId = process.env.VERCEL_TEAM_ID;
  const manifestPath = process.env.RELEASE_MANIFEST_PATH || 'release-artifacts/release-manifest.json';
  if (!deploymentId || !token || !teamId) fail('missing Vercel deployment verification inputs');
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  const manifestBytes = fs.readFileSync(manifestPath);
  manifest.sha256 = crypto.createHash('sha256').update(manifestBytes).digest('hex');
  verifyVercelDeployment({ deploymentId, token, teamId, manifest })
    .then((result) => console.log(`Vercel production deployment verified: ${result.fileCount} deployed files match the attested artifact.`))
    .catch((error) => { console.error(error.message); process.exitCode = 1; });
}

module.exports = { verifyDeploymentFiles, verifyVercelDeployment };
