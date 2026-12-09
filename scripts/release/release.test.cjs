'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { checkWorkflow, checkWorkflows, VERCEL_RENDER_RELEASE_WORKFLOW } = require('../../.github/scripts/check-workflow-policy.cjs');
const { verifyAttestationOutput } = require('./verify-attestation-identity.cjs');
const { currentHeadApprovals, assertCurrentHeadApprovals } = require('./verify-release-reviews.cjs');
const { verifyBackendImage } = require('./verify-backend-image.cjs');
const { assertReleaseScope, assertReleaseScopePaths, changedPaths } = require('./check-release-scope.cjs');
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

test('release workflow policy rejects non-develop push triggers and missing GHCR_PULL_TOKEN', () => {
  const workflowPath = path.resolve(__dirname, '../../.github/workflows/release-vercel-render.yml');
  const raw = fs.readFileSync(workflowPath, 'utf8');
  const branchErrors = checkWorkflow(VERCEL_RENDER_RELEASE_WORKFLOW, raw.replace('- develop', '- feature/unsafe'));
  assert.ok(branchErrors.some((e) => /only on develop/.test(e)));
  const tokenErrors = checkWorkflow(VERCEL_RENDER_RELEASE_WORKFLOW, raw.replace(/GHCR_PULL_TOKEN/g, 'MISSING_TOKEN'));
  assert.ok(tokenErrors.some((e) => /private GHCR pull credential/.test(e)));
});

test('workflow policy fails closed when the required production release workflow is missing', () => {
  assert.ok(checkWorkflows([{ name: 'ci.yml', text: 'name: CI\non: push' }]).some((problem) => /missing required production release workflow/.test(problem)));
});

test('verifyAttestationOutput accepts push provenance and rejects wrong signer, SHA, runId, trigger, missing evidence, and tampered digest', () => {
  const manifest = makeValidManifest();
  const valid = makeValidAttestation(manifest);
  assert.equal(verifyAttestationOutput(valid, manifest, VALID_DIGEST), true);
  const push = makeValidAttestation(manifest);
  push[0].verificationResult.signature.certificate.buildTrigger = 'push';
  assert.equal(verifyAttestationOutput(push, manifest, VALID_DIGEST), true);

  assert.throws(() => verifyAttestationOutput([], manifest, VALID_DIGEST), /no verified attestation entries/);

  const wrongSigner = makeValidAttestation(manifest);
  wrongSigner[0].verificationResult.signature.certificate.buildSignerURI = 'https://github.com/evil/repo/.github/workflows/evil.yml@refs/heads/main';
  assert.throws(() => verifyAttestationOutput(wrongSigner, manifest, VALID_DIGEST), /no attestation matches/);

  const wrongSha = makeValidAttestation(manifest);
  wrongSha[0].verificationResult.signature.certificate.githubWorkflowSHA = OTHER_SHA;
  assert.throws(() => verifyAttestationOutput(wrongSha, manifest, VALID_DIGEST), /no attestation matches/);

  const wrongTrigger = makeValidAttestation(manifest);
  wrongTrigger[0].verificationResult.signature.certificate.buildTrigger = 'pull_request';
  assert.throws(() => verifyAttestationOutput(wrongTrigger, manifest, VALID_DIGEST), /no attestation matches/);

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

test('release scope allows new frontend/backend source, tests, and docs without allowlist edits', () => {
  const changed = [
    'apps/frontend/src/pages/customer/NewPage.tsx',
    'apps/backend/src/services/new-feature.service.ts',
    'apps/backend/src/services/__tests__/new-feature.test.ts',
    'docs/05_Features/new-feature.md',
  ];
  assert.deepEqual(assertReleaseScopePaths(changed), changed);
});

test('release scope requires trusted review for sensitive release infrastructure', () => {
  for (const file of ['.github/workflows/release-vercel-render.yml', '.github/scripts/quality-gates.test.cjs', 'scripts/release/check-release-scope.cjs', 'scripts/security-audit.mjs', 'vercel.json', 'apps/backend/Dockerfile', '.dockerignore', 'infra/production.tf', 'package-lock.json']) {
    assert.throws(() => assertReleaseScopePaths([file]), /protected release infrastructure/);
    assert.deepEqual(assertReleaseScopePaths([file], { protectedChangesReviewed: true }), [file]);
  }
});

test('protected release reviews require two distinct approvals on the current PR head', () => {
  const reviews = [
    { user: { login: 'reviewer-a' }, state: 'APPROVED', commit_id: VALID_SHA },
    { user: { login: 'reviewer-b' }, state: 'APPROVED', commit_id: VALID_SHA },
    { user: { login: 'reviewer-c' }, state: 'APPROVED', commit_id: OTHER_SHA },
  ];
  assert.equal(currentHeadApprovals(reviews, VALID_SHA), 2);
  assert.equal(assertCurrentHeadApprovals(reviews, VALID_SHA), 2);
  assert.throws(() => assertCurrentHeadApprovals(reviews.slice(0, 1), VALID_SHA), /requires 2 current-head approvals/);
  const dismissed = [...reviews, { user: { login: 'reviewer-a' }, state: 'CHANGES_REQUESTED', commit_id: VALID_SHA }];
  assert.throws(() => assertCurrentHeadApprovals(dismissed, VALID_SHA), /requires 2 current-head approvals/);
});

test('release scope uses the actual base-to-source commit range and rejects unrelated bases', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'eh-release-range-'));
  try {
    const run = (args) => require('node:child_process').execFileSync('git', args, { cwd: tmpDir, stdio: 'ignore' });
    run(['init', '-q']);
    run(['config', 'user.email', 'test@example.invalid']);
    run(['config', 'user.name', 'Release Test']);
    fs.writeFileSync(path.join(tmpDir, 'base.txt'), 'base');
    run(['add', '.']); run(['commit', '-qm', 'base']);
    const base = require('node:child_process').execFileSync('git', ['rev-parse', 'HEAD'], { cwd: tmpDir, encoding: 'utf8' }).trim();
    fs.writeFileSync(path.join(tmpDir, 'new-source.ts'), 'source');
    run(['add', '.']); run(['commit', '-qm', 'source']);
    const source = require('node:child_process').execFileSync('git', ['rev-parse', 'HEAD'], { cwd: tmpDir, encoding: 'utf8' }).trim();
    assert.deepEqual(changedPaths(base, source, tmpDir), ['new-source.ts']);
    assert.throws(() => changedPaths(source, base, tmpDir), /not an ancestor/);
    assert.throws(() => assertReleaseScope(base, source, tmpDir), /required release control file is missing/);
    fs.mkdirSync(path.join(tmpDir, '.github', 'workflows'), { recursive: true });
    fs.writeFileSync(path.join(tmpDir, '.github', 'workflows', 'release-vercel-render.yml'), 'on: push');
    fs.writeFileSync(path.join(tmpDir, 'vercel.json'), '{}');
    assert.deepEqual(assertReleaseScope(base, source, tmpDir), ['new-source.ts']);
  } finally { fs.rmSync(tmpDir, { recursive: true, force: true }); }
});

test('release workflow validates stale and superseded candidates before provider mutations', () => {
  const workflowPath = path.resolve(__dirname, '../../.github/workflows/release-vercel-render.yml');
  const raw = fs.readFileSync(workflowPath, 'utf8');
  assert.match(raw, /cancel-in-progress:\s*false/);
  assert.match(raw, /Stale release before Vercel deployment/);
  assert.match(raw, /Stale release before Render deployment/);
  assert.match(raw, /refs\/heads\/develop/);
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
