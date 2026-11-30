import { afterEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
vi.mock('./lib/prisma.js', () => ({ prisma: {} }));
import app, { corsOrigin } from './app.js';

const originalOrigins = [...corsOrigin];
const frontendOrigin = 'https://electrohub-commerce.vercel.app';

afterEach(() => {
  corsOrigin.splice(0, corsOrigin.length, ...originalOrigins);
});

describe('credentialed browser CORS', () => {
  it('allows the exact frontend origin and credentialed preflight requests', async () => {
    corsOrigin.splice(0, corsOrigin.length, frontendOrigin);
    const response = await request(app).options('/api/auth/customer/refresh')
      .set('Origin', frontendOrigin)
      .set('Access-Control-Request-Method', 'POST')
      .set('Access-Control-Request-Headers', 'authorization,content-type')
      .expect(204);

    expect(response.headers['access-control-allow-origin']).toBe(frontendOrigin);
    expect(response.headers['access-control-allow-credentials']).toBe('true');
    expect(response.headers['access-control-allow-methods']).toContain('POST');
    expect(response.headers['access-control-allow-headers']).toContain('authorization');
  });

  it('does not grant credentialed CORS access to an unlisted origin', async () => {
    corsOrigin.splice(0, corsOrigin.length, frontendOrigin);
    const response = await request(app).options('/api/auth/customer/refresh')
      .set('Origin', 'https://attacker.example')
      .set('Access-Control-Request-Method', 'POST')
      .expect(204);

    expect(response.headers['access-control-allow-origin']).toBeUndefined();
  });
});
