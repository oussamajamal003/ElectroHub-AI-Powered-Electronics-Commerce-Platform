'use strict';

const fs = require('node:fs');
const { isDeepStrictEqual } = require('node:util');
const {
  EXPECTED,
  assertRenderImageService,
  buildRenderImagePatch,
} = require('./release-utils.cjs');

const RENDER_API = 'https://api.render.com/v1';
const EXPECTED_REPO = `https://github.com/${EXPECTED.repository}`;

function fail(message) { throw new Error(message); }

function assertRegistryCredential(credential, expectedName, username) {
  if (typeof credential?.id !== 'string' || credential.id.length === 0 || credential.name !== expectedName || credential.registry !== 'GITHUB' || credential.username !== username) {
    fail('Render did not confirm the required GHCR registry credential fields');
  }
  return credential;
}

async function api(method, route, body) {
  const token = process.env.RENDER_API_KEY;
  if (!token) fail('Render API credential is unavailable');
  const response = await fetch(`${RENDER_API}${route}`, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/json',
      'Content-Type': 'application/json',
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  if (!response.ok) {
    // Never log the response body: provider errors can echo request metadata.
    fail(`Render ${method} ${route.split('?')[0]} failed with HTTP ${response.status}`);
  }
  if (response.status === 204) return null;
  return response.json();
}

function assertNativeProductionService(service, approvedImagePath) {
  if (service?.id !== EXPECTED.renderServiceId || service.name !== 'electrohub-api' || service.ownerId !== EXPECTED.renderOwnerId || service.type !== 'web_service') fail('Render service identity differs from the explicitly approved production API service');
  if (service.autoDeployTrigger !== 'off' && service.autoDeploy !== 'no') fail('Render automatic Git deploys must remain disabled');
  const details = service.serviceDetails || {};
  const imageBacked = details.runtime === 'image' || details.env === 'image';
  if (imageBacked) {
    const imagePrefix = `${EXPECTED.image}@sha256:`;
    const currentDigest = service.imagePath?.startsWith(imagePrefix) ? service.imagePath.slice(imagePrefix.length) : '';
    if (!/^[a-f0-9]{64}$/.test(currentDigest) || typeof service.registryCredential?.id !== 'string') fail('Render image-backed service does not use the approved GHCR package and registry credential');
    if (approvedImagePath && !approvedImagePath.startsWith(imagePrefix)) fail('approved Render image path is invalid');
  } else {
    if (service.repo !== EXPECTED_REPO || service.branch !== 'develop' || service.rootDir !== '') fail('Render Git source does not match the verified ElectroHub develop service');
    if (details.runtime !== 'node' || details.env !== 'node') fail('Render native Node service runtime changed');
    if (service.image) fail('Render service is already image-backed; refusing an implicit repeat transition');
  }
  if (details.url !== EXPECTED.backendOrigin || details.region !== 'singapore' || details.healthCheckPath !== '/health/ready') fail('Render service origin, region or readiness path changed');
  if (details.maintenanceMode?.enabled) fail('Render service is in maintenance mode');
  return service;
}

function preservedServiceConfiguration(service) {
  const details = service?.serviceDetails || {};
  return {
    serviceIdentity: { id: service?.id, name: service?.name, ownerId: service?.ownerId, type: service?.type },
    autoDeployTrigger: service?.autoDeployTrigger,
    autoDeploy: service?.autoDeploy,
    plan: details.plan,
    buildPlan: details.buildPlan,
    numInstances: details.numInstances,
    healthCheckPath: details.healthCheckPath,
    region: details.region,
    url: details.url,
    ipAllowList: details.ipAllowList,
    openPorts: details.openPorts,
    renderSubdomainPolicy: details.renderSubdomainPolicy,
    previews: details.previews,
    pullRequestPreviewsEnabled: details.pullRequestPreviewsEnabled,
    maintenanceMode: details.maintenanceMode,
    disk: details.disk,
    disks: service?.disks,
    autoscaling: details.autoscaling,
    maxShutdownDelaySeconds: details.maxShutdownDelaySeconds,
    preDeployCommand: details.preDeployCommand,
  };
}

function assertServiceConfigurationPreserved(before, after) {
  if (!isDeepStrictEqual(preservedServiceConfiguration(before), preservedServiceConfiguration(after))) {
    fail('Render image-source update changed an existing service, health, networking, compute, or persistence setting');
  }
}

function parseEnvVarsResponse(response) {
  if (!Array.isArray(response)) fail('Render did not return the service environment-variable inventory');
  return response.map((item) => item?.envVar?.key).filter((key) => typeof key === 'string').sort();
}

async function assertRequiredRuntimeKeys() {
  const vars = await api('GET', `/services/${EXPECTED.renderServiceId}/env-vars?limit=100`);
  const keys = parseEnvVarsResponse(vars);
  for (const key of ['DATABASE_URL', 'DIRECT_URL']) if (!keys.includes(key)) fail(`Render service is missing the required ${key} runtime setting`);
  return keys;
}

async function preflight() {
  const digest = process.env.BACKEND_IMAGE_DIGEST;
  const approvedImagePath = digest ? `${EXPECTED.image}@${digest}` : undefined;
  const service = assertNativeProductionService(await api('GET', `/services/${EXPECTED.renderServiceId}`), approvedImagePath);
  const envKeys = await assertRequiredRuntimeKeys();
  console.log(`Render preflight passed for ${service.id}; preserving ${envKeys.length} existing runtime variables by omitting env fields from the update.`);
  return { serviceId: service.id, environmentVariableCount: envKeys.length };
}

async function sleep(ms) { return new Promise((resolve) => setTimeout(resolve, ms)); }

async function applyImageRelease() {
  const manifestPath = process.env.RELEASE_MANIFEST_PATH || 'release-artifacts/release-manifest.json';
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  const imagePath = `${manifest.artifacts.backend.image}@${manifest.artifacts.backend.digest}`;
  const username = process.env.GHCR_PULL_USERNAME;
  const token = process.env.GHCR_PULL_TOKEN;
  if (!username || !token) fail('Render GHCR pull credential is unavailable; service configuration was not changed');
  if (manifest.providers?.renderServiceId !== EXPECTED.renderServiceId || manifest.providers?.renderOwnerId !== EXPECTED.renderOwnerId || manifest.artifacts.backend.image !== EXPECTED.image) fail('release manifest targets a different Render service or image');
  const previousService = assertNativeProductionService(await api('GET', `/services/${EXPECTED.renderServiceId}`), imagePath);
  const previousEnvKeys = await assertRequiredRuntimeKeys();

  // Unique immutable registry credential; the service is not changed until it is created successfully.
  const credentialName = `electrohub-prod-ghcr-${manifest.workflow.runId}`;
  const responseCredential = await api('POST', '/registrycredentials', {
    registry: 'GITHUB',
    name: credentialName,
    username,
    authToken: token,
    ownerId: EXPECTED.renderOwnerId,
  });
  let credential;
  try {
    credential = assertRegistryCredential(responseCredential, credentialName, username);
  } catch (error) {
    if (typeof responseCredential?.id === 'string' && responseCredential.id.length > 0) {
      try {
        await api('DELETE', `/registrycredentials/${encodeURIComponent(responseCredential.id)}`);
      } catch (cleanupError) {
        throw new Error(`${error.message}; failed to remove the unverified Render registry credential (${cleanupError.message})`);
      }
    }
    throw error;
  }
  const patch = buildRenderImagePatch({ imagePath, registryCredentialId: credential.id, ownerId: EXPECTED.renderOwnerId });
  let updated;
  try {
    updated = await api('PATCH', `/services/${EXPECTED.renderServiceId}`, patch);
  } catch (error) {
    await api('DELETE', `/registrycredentials/${encodeURIComponent(credential.id)}`).catch(() => {});
    throw error;
  }
  assertRenderImageService(updated, imagePath, credential.id);
  assertServiceConfigurationPreserved(previousService, updated);
  const updatedEnvKeys = await assertRequiredRuntimeKeys();
  if (!isDeepStrictEqual(previousEnvKeys, updatedEnvKeys)) fail('Render runtime environment-variable names changed during the image-source update');

  const created = await api('POST', `/services/${EXPECTED.renderServiceId}/deploys`, { imageUrl: imagePath });
  const deploy = created?.deploy || created;
  if (!deploy?.id) fail('Render did not return an image deployment ID after the exact-digest deploy request');
  const deadline = Date.now() + 20 * 60 * 1000;
  let current = deploy;
  while (Date.now() < deadline) {
    current = await api('GET', `/services/${EXPECTED.renderServiceId}/deploys/${encodeURIComponent(deploy.id)}`);
    if (current.status === 'live' || current.status === 'build_failed' || current.status === 'update_failed' || current.status === 'canceled') break;
    await sleep(10_000);
  }
  if (current.status !== 'live') fail(`Render digest-pinned deploy did not become live (status=${current.status || 'unknown'})`);
  if (current.image?.ref !== imagePath || current.image?.sha !== manifest.artifacts.backend.digest) fail('Render live deployment does not report the exact approved image reference and digest');
  assertRenderImageService(await api('GET', `/services/${EXPECTED.renderServiceId}`), imagePath, credential.id);
  const health = await fetch(`${EXPECTED.backendOrigin}/health/ready`, { signal: AbortSignal.timeout(20_000) });
  if (!health.ok) fail(`Render production readiness endpoint returned HTTP ${health.status}`);
  const readiness = await health.json();
  if (readiness?.data?.status !== 'ready' || readiness?.data?.database !== 'connected') fail('Render readiness response does not confirm the production database connection');
  console.log(`Render service ${EXPECTED.renderServiceId} is live on the verified image digest and /health/ready is healthy.`);
  return { serviceId: EXPECTED.renderServiceId, deployId: deploy.id, image: imagePath, digest: manifest.artifacts.backend.digest, registryCredentialId: credential.id };
}

if (require.main === module) {
  const mode = process.argv[2];
  const operation = mode === 'preflight' ? preflight : mode === 'apply' ? applyImageRelease : null;
  if (!operation) fail('usage: node render-image-release.cjs <preflight|apply>');
  operation().catch((error) => { console.error(error.message); process.exitCode = 1; });
}

module.exports = { applyImageRelease, assertNativeProductionService, assertRegistryCredential, assertServiceConfigurationPreserved, parseEnvVarsResponse, preflight, preservedServiceConfiguration };
