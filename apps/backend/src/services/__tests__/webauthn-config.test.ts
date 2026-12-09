import { afterEach, describe, expect, it, vi } from 'vitest';
vi.mock('../../lib/prisma.js', () => ({ prisma: {} }));
import { env } from '../../config/env.js';
import { webauthnConfig } from '../admin-mfa.service.js';

const original = { ...env };
afterEach(() => { Object.assign(env, original); });

describe('production WebAuthn relying party configuration', () => {
  it('defaults the RP ID and origin to the exact frontend browser origin', () => {
    env.FRONTEND_URL = 'https://electrohub-commerce.vercel.app';
    delete env.WEBAUTHN_RP_ID;
    delete env.WEBAUTHN_ORIGIN;

    expect(webauthnConfig()).toMatchObject({
      rpID: 'electrohub-commerce.vercel.app',
      origin: 'https://electrohub-commerce.vercel.app',
    });
  });

  it('uses the explicit matching production RP ID and origin', () => {
    env.FRONTEND_URL = 'https://electrohub-commerce.vercel.app';
    env.WEBAUTHN_RP_ID = 'electrohub-commerce.vercel.app';
    env.WEBAUTHN_ORIGIN = 'https://electrohub-commerce.vercel.app';

    expect(webauthnConfig()).toMatchObject({
      rpID: 'electrohub-commerce.vercel.app',
      origin: 'https://electrohub-commerce.vercel.app',
    });
  });
});
