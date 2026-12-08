'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { checkWorkflow, VERCEL_RENDER_RELEASE_WORKFLOW } = require('../../.github/scripts/check-workflow-policy.cjs');
const { verifyAttestationOutput } = require('./verify-attestation-identity.cjs');
const { verifyBackendImage } = require('./verify-backend-image.cjs');
const { assertReleaseScope, assertReleaseScopePaths } = require('./check-release-scope.cjs');
const { verifyDeploymentFiles } = require('./verify-vercel-deployment.cjs');
const { assertNativeProductionService, assertRegistryCredential } = require('./render-image-release.cjs');
const { EXPECTED, assertRenderImageService, assertRenderLiveDeployment } = require('./release-utils.cjs');

const VALID_SHA = 'a'.repeat(40);
const OTHER_SHA = 'b'.repeat(40);
const VALID_DIGEST = `sha256:${'c'.repeat(64)}`;

function makeValidManifest() {
  return {
    schemaVersion: 1,
    authorizationReference: 'PR-66',
    repository: {
      name: EXPECTED.repository,
      id: EXPECTED.repositoryId,
      ownerId: EXPECTED.repositoryOwnerId,
    },
    source: {
      ref: EXPECTED.sourceRef,
      sha: VALID_SHA,
    },
    workflow: {
      path: EXPECTED.workflow,
      sha: VALID_SHA,
      runId: 123456,
      runAttempt: 1,
    },
    providers: {
      vercelProjectId: EXPECTED.vercelProjectId,
      renderServiceId: EXPECTED.renderServiceId,
      renderOwnerId: EXPECTED.renderOwnerId,
      supabaseProjectRef: EXPECTED.supabaseProjectRef,
      frontendOrigin: EXPECTED.frontendOrigin,
      backendOrigin: EXPECTED.backendOrigin,
    },
    artifacts: {
      frontend: {
        archiveSha256: 'd'.repeat(64),
        files: [{ path: 'index.html', sha256: 'e'.repeat(64), size: 100 }],
      },
      backend: {
        image: EXPECTED.image,
        digest: VALID_DIGEST,
        platform: 'linux/amd64',
      },
    },
    materials: {
      'package.json': 'f'.repeat(64),
    },
  };
}

function makeValidAttestation(manifest, subjectDigest = VALID_DIGEST) {
  const expectedSigner = `https://github.com/${EXPECTED.repository}/${EXPECTED.workflow}@${EXPECTED.sourceRef}`;
  const expectedInvocation = `https://github.com/${EXPECTED.repository}/actions/runs/${manifest.workflow.runId}/attempts/${manifest.workflow.runAttempt}`;
  return [
    {
      verificationResult: {
        statement: {
          predicateType: 'https://slsa.dev/provenance/v1',
          subject: [{ digest: { sha256: subjectDigest.replace(/^sha256:/, '') } }],
        },
        signature: {
          certificate: {
            issuer: EXPECTED.issuer,
            buildSignerURI: expectedSigner,
            buildSignerDigest: manifest.source.sha,
            sourceRepositoryURI: `https://github.com/${EXPECTED.repository}`,
            sourceRepositoryIdentifier: EXPECTED.repositoryId,
            sourceRepositoryOwnerIdentifier: EXPECTED.repositoryOwnerId,
            sourceRepositoryRef: EXPECTED.sourceRef,
            sourceRepositoryDigest: `sha1:${manifest.source.sha}`,
            runnerEnvironment: 'github-hosted',
            runInvocationURI: expectedInvocation,
            buildTrigger: 'workflow_dispatch',
            githubWorkflowRepository: EXPECTED.repository,
            githubWorkflowRef: EXPECTED.sourceRef,
            githubWorkflowSHA: manifest.source.sha,
            subjectAlternativeName: expectedSigner,
          },
        },
        verifiedTimestamps: [{ timestamp: '2026-12-06T00:00:00Z' }],
      },
    },
  ];
}

test('release workflow policy accepts the real release-vercel-render.yml', () => {
  const workflowPath = path.resolve(__dirname, '../../.github/workflows/release-vercel-render.yml');
  const raw = fs.readFileSync(workflowPath, 'utf8');
  assert.doesNotThrow(() => checkWorkflow(VERCEL_RENDER_RELEASE_WORKFLOW, raw));
  assert.ok(raw.includes('          RELEASE_MANIFEST_PATH: release-artifacts/manifest/release-manifest.json'));
  assert.ok(raw.includes('          GHCR_PULL_USERNAME: ${{ github.repository_owner }}'));
});

test('release workflow policy rejects push triggers and missing GHCR_PULL_TOKEN', () => {
  const workflowPath = path.resolve(__dirname, '../../.github/workflows/release-vercel-render.yml');
  const raw = fs.readFileSync(workflowPath, 'utf8');
  const pushErrors = checkWorkflow(VERCEL_RENDER_RELEASE_WORKFLOW, raw.replace(/\r?\n\s*workflow_dispatch:/, '\n  push:'));
  assert.ok(pushErrors.some((e) => /workflow_dispatch only/.test(e)));
  const tokenErrors = checkWorkflow(VERCEL_RENDER_RELEASE_WORKFLOW, raw.replace(/GHCR_PULL_TOKEN/g, 'MISSING_TOKEN'));
  assert.ok(tokenErrors.some((e) => /private GHCR pull credential/.test(e)));
});

test('verifyAttestationOutput accepts valid attestation and rejects wrong signer, SHA, runId, missing evidence, and tampered digest', () => {
  const manifest = makeValidManifest();
  const valid = makeValidAttestation(manifest);
  assert.equal(verifyAttestationOutput(valid, manifest, VALID_DIGEST), true);

  assert.throws(() => verifyAttestationOutput([], manifest, VALID_DIGEST), /no verified attestation entries/);

  const wrongSigner = makeValidAttestation(manifest);
  wrongSigner[0].verificationResult.signature.certificate.buildSignerURI = 'https://github.com/evil/repo/.github/workflows/evil.yml@refs/heads/main';
  assert.throws(() => verifyAttestationOutput(wrongSigner, manifest, VALID_DIGEST), /no attestation matches/);

  const wrongSha = makeValidAttestation(manifest);
  wrongSha[0].verificationResult.signature.certificate.githubWorkflowSHA = OTHER_SHA;
  assert.throws(() => verifyAttestationOutput(wrongSha, manifest, VALID_DIGEST), /no attestation matches/);

  const replayedRun = makeValidAttestation(manifest);
  replayedRun[0].verificationResult.signature.certificate.runInvocationURI = `https://github.com/${EXPECTED.repository}/actions/runs/999999/attempts/1`;
  assert.throws(() => verifyAttestationOutput(replayedRun, manifest, VALID_DIGEST), /no attestation matches/);

  assert.throws(() => verifyAttestationOutput(valid, manifest, `sha256:${'f'.repeat(64)}`), /no attestation matches/);
});

test('verifyBackendImage accepts matching OCI index and rejects tampered manifest or stale metadata', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'eh-release-test-'));
  try {
    const manifestObj = {
      schemaVersion: 2,
      mediaType: 'application/vnd.oci.image.index.v1+json',
      manifests: [{ platform: { os: 'linux', architecture: 'amd64' }, digest: `sha256:${'1'.repeat(64)}` }],
    };
    const rawBytes = Buffer.from(JSON.stringify(manifestObj));
    const digest = `sha256:${crypto.createHash('sha256').update(rawBytes).digest('hex')}`;
    const rawPath = path.join(tmpDir, 'manifest.json');
    const metaPath = path.join(tmpDir, 'meta.json');
    fs.writeFileSync(rawPath, rawBytes);
    fs.writeFileSync(metaPath, JSON.stringify({
      image: EXPECTED.image,
      platform: 'linux/amd64',
      sourceSha: VALID_SHA,
      runId: 42,
      runAttempt: 1,
      digest,
    }));

    const res = verifyBackendImage({ rawManifestPath: rawPath, metadataPath: metaPath, sourceSha: VALID_SHA, runId: 42, runAttempt: 1 });
    assert.equal(res.digest, digest);

    assert.throws(
      () => verifyBackendImage({ rawManifestPath: rawPath, metadataPath: metaPath, sourceSha: OTHER_SHA, runId: 42, runAttempt: 1 }),
      /stale or bound/
    );

    fs.writeFileSync(rawPath, Buffer.from('{"manifests":[]}'));
    assert.throws(
      () => verifyBackendImage({ rawManifestPath: rawPath, metadataPath: metaPath, sourceSha: VALID_SHA, runId: 42, runAttempt: 1 }),
      /do not match/
    );
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('assertReleaseScope rejects invalid SHA formats', () => {
  assert.throws(() => assertReleaseScope('not-a-sha'), /40-character SHA/);
});

test('assertReleaseScopePaths allows the reviewed admin email placeholder and transaction-mock files', () => {
  const changed = [
    '.github/workflows/release-vercel-render.yml',
    'vercel.json',
    'apps/backend/src/services/__tests__/admin-team.service.test.ts',
    'apps/frontend/src/pages/admin/AdminForgotPasswordPage.tsx',
    'apps/frontend/src/pages/admin/AdminLoginPage.test.tsx',
    'apps/frontend/src/pages/admin/AdminLoginPage.tsx',
  ];

  assert.deepEqual(assertReleaseScopePaths(changed), changed);
});

test('assertReleaseScopePaths rejects unrelated frontend and backend files', () => {
  const required = ['.github/workflows/release-vercel-render.yml', 'vercel.json'];
  assert.throws(() => assertReleaseScopePaths([...required, 'apps/frontend/src/pages/customer/HomePage.tsx']), /out-of-scope changes/);
  assert.throws(() => assertReleaseScopePaths([...required, 'apps/backend/src/services/account.service.ts']), /out-of-scope changes/);
});

test('assertReleaseScopePaths requires the exact release workflow and Vercel config', () => {
  assert.throws(() => assertReleaseScopePaths(['vercel.json']), /missing the exact-SHA workflow or Vercel Git-deploy gate/);
  assert.throws(() => assertReleaseScopePaths(['.github/workflows/release-vercel-render.yml']), /missing the exact-SHA workflow or Vercel Git-deploy gate/);
});

test('verifyDeploymentFiles separates attested config from static files', () => {
  const manifest = makeValidManifest();
  manifest.artifacts.frontend.configSha256 = 'a'.repeat(64);
  const staticFile = manifest.artifacts.frontend.files[0];
  const actualFiles = [
    { path: `src/.vercel/output/static/${staticFile.path}`, sha256: staticFile.sha256 },
    { path: 'src/.vercel/output/config.json', sha256: manifest.artifacts.frontend.configSha256 },
  ];

  assert.equal(verifyDeploymentFiles(manifest, actualFiles), 1);
  assert.throws(
    () => verifyDeploymentFiles(manifest, [...actualFiles, { path: 'src/.vercel/output/static/unexpected.js', sha256: 'f'.repeat(64) }]),
    /static file count differs.*unexpected=unexpected\.js/
  );
  assert.throws(
    () => verifyDeploymentFiles(manifest, [{ ...actualFiles[0] }, { path: 'src/.vercel/output/config.json', sha256: 'b'.repeat(64) }]),
    /configuration differs/
  );
});

test('assertRegistryCredential validates Render response fields without requiring omitted ownerId', () => {
  const credential = {
    id: 'rc-12345',
    name: 'electrohub-prod-ghcr-123456',
    registry: 'GITHUB',
    username: 'oussamajamal003',
  };

  assert.equal(assertRegistryCredential(credential, credential.name, credential.username), credential);
  assert.throws(
    () => assertRegistryCredential({ ...credential, registry: 'DOCKER' }, credential.name, credential.username),
    /required GHCR registry credential fields/
  );
});

test('assertRenderImageService accepts Render API root-level image configuration', () => {
  const imagePath = `${EXPECTED.image}@${VALID_DIGEST}`;
  const service = {
    id: EXPECTED.renderServiceId,
    name: 'electrohub-api',
    ownerId: EXPECTED.renderOwnerId,
    imagePath,
    registryCredential: { id: 'rgc-12345' },
    serviceDetails: {
      runtime: 'image',
      healthCheckPath: '/health/ready',
      url: EXPECTED.backendOrigin,
      region: 'singapore',
    },
  };

  assert.equal(assertRenderImageService(service, imagePath, 'rgc-12345'), service);
});

test('assertRenderLiveDeployment checks pinned index reference and resolved platform digest', () => {
  const imagePath = `${EXPECTED.image}@${VALID_DIGEST}`;
  const deploy = {
    status: 'live',
    image: { ref: imagePath, sha: `sha256:${'d'.repeat(64)}` },
  };

  assert.equal(assertRenderLiveDeployment(deploy, imagePath), deploy);
  assert.throws(
    () => assertRenderLiveDeployment({ ...deploy, image: { ...deploy.image, ref: `${EXPECTED.image}@${'sha256:' + 'e'.repeat(64)}` } }, imagePath),
    /exact approved image reference/
  );
  assert.throws(
    () => assertRenderLiveDeployment({ ...deploy, image: { ...deploy.image, sha: 'not-a-digest' } }, imagePath),
    /valid resolved image digest/
  );
});

test('assertNativeProductionService allows retrying an explicitly GHCR image-backed release service', () => {
  const service = {
    id: EXPECTED.renderServiceId,
    name: 'electrohub-api',
    ownerId: EXPECTED.renderOwnerId,
    type: 'web_service',
    autoDeploy: 'no',
    autoDeployTrigger: 'off',
    imagePath: `${EXPECTED.image}@${VALID_DIGEST}`,
    registryCredential: { id: 'rgc-12345' },
    serviceDetails: {
      runtime: 'image',
      env: 'image',
      url: EXPECTED.backendOrigin,
      region: 'singapore',
      healthCheckPath: '/health/ready',
      maintenanceMode: { enabled: false },
    },
  };

  assert.equal(assertNativeProductionService(service, `${EXPECTED.image}@${VALID_DIGEST}`), service);
  assert.throws(
    () => assertNativeProductionService({ ...service, imagePath: 'ghcr.io/other/image@sha256:' + 'f'.repeat(64) }, `${EXPECTED.image}@${VALID_DIGEST}`),
    /approved GHCR package/
  );
});
