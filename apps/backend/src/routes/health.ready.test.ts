import express from 'express';
import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { queryRaw } = vi.hoisted(() => ({ queryRaw: vi.fn() }));

vi.mock('../lib/prisma.js', () => ({
  prisma: { $queryRaw: queryRaw },
}));

vi.mock('../utils/logger.js', () => ({
  loggingHealth: () => ({ status: 'ok', failures: 0 }),
}));

vi.mock('../payment-inprocess-recovery.js', () => ({
  inProcessRecoveryEnabled: () => false,
  inProcessRecoveryRuntime: { snapshot: () => null },
}));

import healthRoutes from './health.routes.js';

describe('Root health & readiness routes (/health, /health/ready)', () => {
  const app = express();
  app.use(healthRoutes);

  beforeEach(() => {
    queryRaw.mockReset();
  });

  it('GET /health returns 200 healthy', async () => {
    const res = await request(app).get('/health');
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ status: 'healthy', service: 'electrohub-backend' });
  });

  it('GET /health/ready returns 200 when database is reachable', async () => {
    queryRaw.mockResolvedValueOnce([{ '?column?': 1 }]);
    const res = await request(app).get('/health/ready');
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ status: 'ready', database: 'connected' });
  });

  it('GET /health/ready returns 503 when database is unavailable', async () => {
    queryRaw.mockRejectedValueOnce(new Error('SELF_SIGNED_CERT_IN_CHAIN'));
    const res = await request(app).get('/health/ready');
    expect(res.status).toBe(503);
    expect(res.body.error).toMatchObject({ status: 'not_ready', database: 'disconnected' });
  });
});
