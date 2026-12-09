'use strict';

const fs = require('node:fs');
const { EXPECTED, assertReleaseManifest, sha256File } = require('./release-utils.cjs');

function fail(message) { throw new Error(message); }

function subjectAlternativeName(certificate) {
  const value = certificate?.subjectAlternativeName;
  if (typeof value === 'string') return value;
  if (typeof value?.value === 'string') return value.value;
  return undefined;
}

function verifyAttestationOutput(output, manifest, subjectDigest) {
  assertReleaseManifest(manifest);
  if (!Array.isArray(output) || output.length === 0) fail('no verified attestation entries were returned');
  const run = manifest.workflow;
  const expectedSigner = `https://github.com/${EXPECTED.repository}/${EXPECTED.workflow}@${EXPECTED.sourceRef}`;
  const expectedInvocation = `https://github.com/${EXPECTED.repository}/actions/runs/${run.runId}/attempts/${run.runAttempt}`;
  const candidates = output.filter((entry) => {
    const result = entry?.verificationResult;
    const cert = result?.signature?.certificate;
    const statement = result?.statement;
    const san = subjectAlternativeName(cert);
    const subjects = statement?.subject;
    if (!cert || !statement || !Array.isArray(subjects)) return false;
    const actualSubject = subjects.some((subject) => subject?.digest?.sha256 === subjectDigest.replace(/^sha256:/, ''));
    return actualSubject &&
      statement.predicateType === 'https://slsa.dev/provenance/v1' &&
      cert.issuer === EXPECTED.issuer &&
      cert.buildSignerURI === expectedSigner &&
      cert.buildSignerDigest === manifest.source.sha &&
      cert.sourceRepositoryURI === `https://github.com/${EXPECTED.repository}` &&
      cert.sourceRepositoryIdentifier === EXPECTED.repositoryId &&
      cert.sourceRepositoryOwnerIdentifier === EXPECTED.repositoryOwnerId &&
      cert.sourceRepositoryRef === EXPECTED.sourceRef &&
      (cert.sourceRepositoryDigest === manifest.source.sha || cert.sourceRepositoryDigest === `sha1:${manifest.source.sha}`) &&
      cert.runnerEnvironment === 'github-hosted' &&
      cert.runInvocationURI === expectedInvocation &&
      ['push', 'workflow_dispatch'].includes(cert.buildTrigger) &&
      cert.githubWorkflowRepository === EXPECTED.repository &&
      cert.githubWorkflowRef === EXPECTED.sourceRef &&
      cert.githubWorkflowSHA === manifest.source.sha &&
      san === expectedSigner &&
      Array.isArray(result.verifiedTimestamps) && result.verifiedTimestamps.length > 0;
  });
  if (candidates.length === 0) {
    const first = output[0]?.verificationResult;
    const cert = first?.signature?.certificate || {};
    const mismatches = [];
    if (first?.statement?.predicateType !== 'https://slsa.dev/provenance/v1') mismatches.push(`predicateType=${first?.statement?.predicateType}`);
    if (cert.issuer !== EXPECTED.issuer) mismatches.push(`issuer=${cert.issuer}`);
    if (cert.buildSignerURI !== expectedSigner) mismatches.push(`buildSignerURI=${cert.buildSignerURI}`);
    if (cert.buildSignerDigest !== manifest.source.sha) mismatches.push(`buildSignerDigest=${cert.buildSignerDigest}`);
    if (cert.sourceRepositoryDigest !== manifest.source.sha && cert.sourceRepositoryDigest !== `sha1:${manifest.source.sha}`) mismatches.push(`sourceRepositoryDigest=${cert.sourceRepositoryDigest}`);
    if (cert.runInvocationURI !== expectedInvocation) mismatches.push(`runInvocationURI=${cert.runInvocationURI}`);
    if (subjectAlternativeName(cert) !== expectedSigner) mismatches.push(`san=${subjectAlternativeName(cert)}`);
    fail(`no attestation matches the pinned repository IDs, trusted workflow, exact source SHA, run, runner, and artifact digest (${mismatches.join(', ')})`);
  }
  return true;
}

if (require.main === module) {
  const [outputPath, manifestPath, subjectDigest, subjectFile] = process.argv.slice(2);
  if (!outputPath || !manifestPath || !subjectDigest) fail('usage: node verify-attestation-identity.cjs <gh-json> <manifest> <sha256:digest> [subject-file]');
  const output = JSON.parse(fs.readFileSync(outputPath, 'utf8'));
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  if (subjectFile && sha256File(subjectFile) !== subjectDigest.replace(/^sha256:/, '')) fail('local subject file digest differs from the verified attestation subject');
  verifyAttestationOutput(output, manifest, subjectDigest);
  console.log('Attestation identity verified: pinned signer, workflow, source, run, runner and subject digest.');
}

module.exports = { subjectAlternativeName, verifyAttestationOutput };
