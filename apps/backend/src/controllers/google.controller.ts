import crypto from 'node:crypto';
import { Request, Response, NextFunction } from 'express';
import { z } from 'zod';
import { env } from '../config/env.js';
import { googleProvider, GoogleIdentity } from '../providers/google.provider.js';
import { GoogleService } from '../services/google.service.js';
import { AppError } from '../middleware/errorHandler.js';
import { setRefreshCookie } from './auth.controller.js';
import { logger } from '../utils/logger.js';
import { createAccountDeletionProof } from '../services/account-deletion-proof.js';

const service = new GoogleService();
const cookieName = 'electrohub_google_transaction';
const clearOptions = { httpOnly: true, secure: env.NODE_ENV === 'production', sameSite: env.NODE_ENV === 'production' ? 'none' as const : 'lax' as const, path: '/api/auth/google' };
const cookieOptions = { ...clearOptions, maxAge: 5 * 60 * 1000 };
const transactionSchema = z.object({
  state: z.string().min(32), verifier: z.string().min(32), nonce: z.string().min(32), expiresAt: z.number(),
  channel: z.string().uuid().optional(),
  diagnostics: z.literal(true).optional(),
  intent: z.literal('ACCOUNT_DELETION').optional(),
  userId: z.string().uuid().optional(),
  identity: z.object({ sub: z.string().min(1), email: z.string().email(), firstName: z.string(), lastName: z.string() }).optional(),
}).superRefine((data, context) => {
  if ((data.intent === 'ACCOUNT_DELETION') !== Boolean(data.userId)) {
    context.addIssue({ code: z.ZodIssueCode.custom, message: 'Invalid OAuth intent' });
  }
});

const SAFE_DIAGNOSTIC_CODE = /^[A-Z0-9_]{1,80}$/;
const GOOGLE_OAUTH_DIAGNOSTIC_STAGES = [
  'authorization_start', 'transaction_cookie_validation', 'state_validation', 'provider_error_handling',
  'authorization_code_validation', 'provider_code_exchange_and_identity_validation',
  'account_deletion_identity_validation', 'account_lookup_and_session_creation',
  'refresh_cookie_issuance', 'completion_cookie_validation',
] as const;
type GoogleOAuthDiagnosticStage = typeof GOOGLE_OAUTH_DIAGNOSTIC_STAGES[number];
const GOOGLE_PROVIDER_ERRORS = new Set(['access_denied', 'interaction_required', 'login_required', 'account_selection_required', 'consent_required', 'invalid_request', 'temporarily_unavailable', 'server_error']);

function diagnosticCode(error: unknown): string {
  const value = typeof error === 'object' && error !== null && 'code' in error ? error.code : undefined;
  return typeof value === 'string' && SAFE_DIAGNOSTIC_CODE.test(value) ? value : 'UNCLASSIFIED';
}

function logGoogleOAuthStage(req: Request, enabled: boolean, stage: string, outcome: string, correlationId = req.id, errorCode?: string) {
  if (!enabled) return;
  logger.info('GOOGLE_OAUTH_STAGE', {
    operation: `auth.google.${stage}`,
    requestId: req.id,
    correlationId,
    stage,
    outcome,
    ...(errorCode ? { errorCode: SAFE_DIAGNOSTIC_CODE.test(errorCode) ? errorCode : 'UNCLASSIFIED' } : {}),
  });
}

function configuration() {
  if (!env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET || !env.GOOGLE_REDIRECT_URI || !env.FRONTEND_URL || !env.JWT_SECRET || env.JWT_SECRET.length < 16) {
    throw new AppError('Google sign-in is currently unavailable.', 503, 'GOOGLE_NOT_CONFIGURED');
  }
  const frontendOrigin = new URL(env.FRONTEND_URL).origin;
  const callback = new URL(env.GOOGLE_REDIRECT_URI);
  const localCallback = (env.NODE_ENV === 'development' || env.NODE_ENV === 'test') &&
    frontendOrigin === 'http://localhost:3000' &&
    (callback.origin === frontendOrigin || (env.NODE_ENV === 'development' && callback.origin === `http://localhost:${env.PORT}`));
  if ((!localCallback && (callback.protocol !== 'https:' || callback.origin !== frontendOrigin || callback.username || callback.password || callback.search || callback.hash)) || callback.pathname !== '/api/auth/google/callback') {
    throw new AppError('Google sign-in is currently unavailable.', 503, 'GOOGLE_NOT_CONFIGURED');
  }
  return { frontendOrigin, secret: env.JWT_SECRET };
}

function seal(data: z.infer<typeof transactionSchema>) {
  const payload = Buffer.from(JSON.stringify(data)).toString('base64url');
  return `${payload}.${crypto.createHmac('sha256', configuration().secret).update(payload).digest('base64url')}`;
}

export function readGoogleTransaction(value: unknown) {
  try {
    if (typeof value !== 'string' || value.length > 4096) throw new Error();
    const [payload, signature, extra] = value.split('.');
    const expected = crypto.createHmac('sha256', configuration().secret).update(payload).digest();
    const received = Buffer.from(signature, 'base64url');
    if (extra || expected.length !== received.length || !crypto.timingSafeEqual(expected, received)) throw new Error();
    const data = transactionSchema.parse(JSON.parse(Buffer.from(payload, 'base64url').toString()));
    if (data.expiresAt <= Date.now()) throw new Error();
    return data;
  } catch {
    throw new AppError('Google sign-in expired. Please try again.', 400, 'GOOGLE_STATE_INVALID');
  }
}

function completeGoogleResponse(
  res: Response,
  status: string,
  channel?: string,
  requestId?: string,
  diagnostics = false,
  failure?: { stage: GoogleOAuthDiagnosticStage; errorCode: string },
) {
  if (env.NODE_ENV === 'development' || env.NODE_ENV === 'production') {
    const secret = env.JWT_SECRET;
    if (secret) {
      const payload = Buffer.from(JSON.stringify({
        status, channel, requestId, diagnostics: diagnostics || undefined,
        ...(diagnostics && failure ? { backendStage: failure.stage, errorCode: failure.errorCode } : {}),
        expiresAt: Date.now() + cookieOptions.maxAge,
      })).toString('base64url');
      const signature = crypto.createHmac('sha256', secret).update(payload).digest('base64url');
      res.cookie(`${cookieName}_completion`, `${payload}.${signature}`, cookieOptions);
    }
    const frontendOrigin = new URL(env.FRONTEND_URL || 'http://localhost:3000').origin;
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Cross-Origin-Opener-Policy', 'unsafe-none');
    res.redirect(303, `${frontendOrigin}/api/auth/google/complete`);
    return;
  }
  popup(res, status, channel, requestId, diagnostics);
}

function popup(
  res: Response,
  status: string,
  channel?: string,
  requestId?: string,
  diagnostics = false,
  failure?: { stage: GoogleOAuthDiagnosticStage; errorCode: string },
) {
  const origin = new URL(env.FRONTEND_URL || 'http://localhost:3000').origin;
  const nonce = crypto.randomBytes(24).toString('base64url');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Cross-Origin-Opener-Policy', 'unsafe-none');
  res.setHeader('Content-Security-Policy', `default-src 'none'; script-src 'nonce-${nonce}'; base-uri 'none'; frame-ancestors 'none'`);
  const diagnosticFailure = diagnostics && failure ? { backendStage: failure.stage, errorCode: failure.errorCode } : undefined;
  const message = JSON.stringify({ type: 'electrohub-google', status, ...(channel ? { correlationId: channel } : {}), ...(requestId ? { requestId } : {}), ...(diagnosticFailure ?? {}) }).replace(/</g, '\\u003c');
  const diagnosticsLog = diagnostics
    ? `console.info('[ElectroHub OAuth]',{correlationId:${JSON.stringify(channel || '')},requestId:${JSON.stringify(requestId || '')},stage:'completion_page_loaded',status:${JSON.stringify(status)}${diagnosticFailure ? `,backendStage:${JSON.stringify(diagnosticFailure.backendStage)},errorCode:${JSON.stringify(diagnosticFailure.errorCode)}` : ''}});`
    : '';
  const postMessageLog = diagnostics
    ? `console.info('[ElectroHub OAuth]',{correlationId:${JSON.stringify(channel || '')},requestId:${JSON.stringify(requestId || '')},stage:'completion_message_sent',transport:'postMessage',status:${JSON.stringify(status)}});`
    : '';
  const broadcastChannelLog = diagnostics
    ? `console.info('[ElectroHub OAuth]',{correlationId:${JSON.stringify(channel || '')},requestId:${JSON.stringify(requestId || '')},stage:'completion_message_sent',transport:'BroadcastChannel',status:${JSON.stringify(status)}});`
    : '';
  res.type('html').send(`<!doctype html><html><head><title>Google sign-in</title></head><body><p id="status">Completing Google sign-in...</p><script nonce="${nonce}">${diagnosticsLog}if(window.opener){${postMessageLog}window.opener.postMessage(${message},${JSON.stringify(origin)});window.close();}else if(${JSON.stringify(channel || '')}&&typeof BroadcastChannel!=='undefined'){const channel=new BroadcastChannel(${JSON.stringify(`electrohub-google-${channel || ''}`)});${broadcastChannelLog}channel.postMessage(${message});setTimeout(()=>{channel.close();window.close();},100);}else{${diagnostics ? `console.info('[ElectroHub OAuth]',{correlationId:${JSON.stringify(channel || '')},requestId:${JSON.stringify(requestId || '')},stage:'completion_transport_unavailable'});` : ''}document.getElementById('status').textContent='You may close this window.';}</script></body></html>`);
}

export const completeGoogle = (req: Request, res: Response) => {
  res.clearCookie(`${cookieName}_completion`, clearOptions);
  try {
    const value: unknown = req.cookies?.[`${cookieName}_completion`];
    if (typeof value !== 'string' || value.length > 1024 || !env.JWT_SECRET) throw new Error();
    const [payload, signature, extra] = value.split('.');
    const expected = crypto.createHmac('sha256', env.JWT_SECRET).update(payload).digest();
    const received = Buffer.from(signature, 'base64url');
    if (extra || received.length !== expected.length || !crypto.timingSafeEqual(received, expected)) throw new Error();
    const completion = z.object({
      status: z.enum(['success', 'failure', 'cancelled', 'linking_required']),
      channel: z.string().uuid().optional(), requestId: z.string().regex(/^[A-Za-z0-9_-]{1,100}$/).optional(),
      diagnostics: z.literal(true).optional(), backendStage: z.enum(GOOGLE_OAUTH_DIAGNOSTIC_STAGES).optional(),
      errorCode: z.string().regex(SAFE_DIAGNOSTIC_CODE).optional(), expiresAt: z.number(),
    }).parse(JSON.parse(Buffer.from(payload, 'base64url').toString()));
    if (completion.expiresAt <= Date.now()) throw new Error();
    logGoogleOAuthStage(req, completion.diagnostics === true, 'completion_cookie_validation', 'succeeded', completion.channel ?? req.id);
    popup(res, completion.status, completion.channel, completion.requestId ?? req.id, completion.diagnostics === true,
      completion.backendStage && completion.errorCode ? { stage: completion.backendStage, errorCode: completion.errorCode } : undefined);
  } catch (error) {
    logger.error('Google completion failed', { operation: 'auth.google.complete.failed', stage: 'completion_cookie_validation', requestId: req.id, errorCode: diagnosticCode(error) });
    popup(res, 'failure', undefined, req.id);
  }
};

function createAuthorization(data: z.infer<typeof transactionSchema>) {
  const url = new URL('https://accounts.google.com/o/oauth2/v2/auth');
  url.search = new URLSearchParams({ client_id: env.GOOGLE_CLIENT_ID!, redirect_uri: env.GOOGLE_REDIRECT_URI!, response_type: 'code', scope: 'openid email profile', state: data.state, nonce: data.nonce, code_challenge: crypto.createHash('sha256').update(data.verifier).digest('base64url'), code_challenge_method: 'S256', prompt: 'select_account' }).toString();
  return url.toString();
}

function createTransaction(channel?: string, userId?: string, diagnostics = false) {
  return {
    state: crypto.randomBytes(32).toString('base64url'),
    verifier: crypto.randomBytes(32).toString('base64url'),
    nonce: crypto.randomBytes(32).toString('base64url'),
    expiresAt: Date.now() + cookieOptions.maxAge,
    channel,
    ...(diagnostics ? { diagnostics: true as const } : {}),
    ...(userId ? { intent: 'ACCOUNT_DELETION' as const, userId } : {}),
  };
}

export const startGoogle = (req: Request, res: Response) => {
  let channel: string | undefined;
  let diagnostics = false;
  try {
    channel = z.string().uuid().optional().parse(req.query.channel);
    diagnostics = z.literal('1').optional().parse(req.query.diagnostics) === '1';
    configuration();
    const data = createTransaction(channel, undefined, diagnostics);
    res.cookie(cookieName, seal(data), cookieOptions);
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Cross-Origin-Opener-Policy', 'unsafe-none');
    logGoogleOAuthStage(req, diagnostics, 'transaction_cookie_issued', 'succeeded', channel ?? req.id);
    logGoogleOAuthStage(req, diagnostics, 'authorization_redirect', 'started', channel ?? req.id);
    res.redirect(createAuthorization(data));
  } catch (error) {
    logGoogleOAuthStage(req, diagnostics, 'authorization_start', 'failed', channel ?? req.id, diagnosticCode(error));
    const errorCode = diagnosticCode(error);
    logger.error('Google authorization failed', { operation: 'auth.google.start.failed', stage: 'authorization_start', requestId: req.id, errorCode });
    completeGoogleResponse(res, 'failure', channel, req.id, diagnostics, { stage: 'authorization_start', errorCode });
  }
};

export const prepareGoogleDeletionReauth = (req: Request, res: Response, next: NextFunction) => {
  try {
    const { frontendOrigin } = configuration();
    if (req.get('origin') !== frontendOrigin) throw new AppError('Unable to verify this request. Please try again.', 403, 'ACCOUNT_DELETION_ORIGIN_INVALID');
    const { channel } = z.object({ channel: z.string().uuid() }).parse(req.body);
    const data = createTransaction(channel, req.user!.userId);
    res.cookie(cookieName, seal(data), cookieOptions);
    res.setHeader('Cache-Control', 'no-store');
    res.json({ authorizationUrl: createAuthorization(data) });
  } catch (error) {
    if (error instanceof z.ZodError) return next(new AppError('Unable to start Google verification. Please try again.', 400, 'GOOGLE_STATE_INVALID'));
    next(error);
  }
};

export const callbackGoogle = async (req: Request, res: Response) => {
  let channel: string | undefined;
  let diagnostics = false;
  let stage: GoogleOAuthDiagnosticStage = 'transaction_cookie_validation';
  try {
    const data = readGoogleTransaction(req.cookies?.[cookieName]);
    channel = data.channel;
    diagnostics = data.diagnostics === true;
    const correlationId = channel ?? req.id;
    logGoogleOAuthStage(req, diagnostics, stage, 'succeeded', correlationId);
    res.clearCookie(cookieName, clearOptions);
    stage = 'state_validation';
    if (typeof req.query.state !== 'string' || req.query.state !== data.state || data.identity) throw new Error('Invalid state');
    logGoogleOAuthStage(req, diagnostics, stage, 'succeeded', correlationId);
    if (typeof req.query.error === 'string') {
      const providerError = GOOGLE_PROVIDER_ERRORS.has(req.query.error) ? req.query.error : 'unknown_provider_error';
      stage = 'provider_error_handling';
      logGoogleOAuthStage(req, diagnostics, stage, req.query.error === 'access_denied' ? 'cancelled' : 'provider_error', correlationId,
        req.query.error === 'access_denied' ? undefined : providerError.toUpperCase());
      if (req.query.error === 'access_denied') return completeGoogleResponse(res, 'cancelled', channel, req.id, diagnostics);
      throw new AppError('Google sign-in could not be completed. Please try again.', 400, 'GOOGLE_PROVIDER_ERROR');
    }
    stage = 'authorization_code_validation';
    if (typeof req.query.code !== 'string' || req.query.code.length > 4096) throw new Error('Invalid code');
    logGoogleOAuthStage(req, diagnostics, stage, 'succeeded', correlationId);
    stage = 'provider_code_exchange_and_identity_validation';
    const identity: GoogleIdentity = await googleProvider.verifyCode(req.query.code, data.verifier, data.nonce, diagnostics ? correlationId : undefined);
    logGoogleOAuthStage(req, diagnostics, stage, 'succeeded', correlationId);
    if (data.intent === 'ACCOUNT_DELETION' && data.userId) {
      stage = 'account_deletion_identity_validation';
      await service.verifyDeletionIdentity(data.userId, identity.sub);
      res.cookie('electrohub_account_deletion_proof', createAccountDeletionProof(data.userId), {
        httpOnly: true,
        secure: env.NODE_ENV === 'production',
        sameSite: 'strict',
        path: '/api/account',
        maxAge: 5 * 60 * 1000,
      });
      logGoogleOAuthStage(req, diagnostics, stage, 'succeeded', correlationId);
      return completeGoogleResponse(res, 'success', channel, req.id, diagnostics);
    }
    stage = 'account_lookup_and_session_creation';
    logGoogleOAuthStage(req, diagnostics, stage, 'started', correlationId);
    const result = await service.signIn(identity, diagnostics ? correlationId : undefined);
    if ('linkingRequired' in result) {
      res.cookie(cookieName, seal({ ...data, identity, expiresAt: Date.now() + cookieOptions.maxAge }), cookieOptions);
      logGoogleOAuthStage(req, diagnostics, stage, 'linking_required', correlationId);
      return completeGoogleResponse(res, 'linking_required', channel, req.id, diagnostics);
    }
    stage = 'refresh_cookie_issuance';
    setRefreshCookie(res, result.refreshToken);
    logGoogleOAuthStage(req, diagnostics, 'account_lookup_and_session_creation', 'succeeded', correlationId);
    logGoogleOAuthStage(req, diagnostics, stage, 'succeeded', correlationId);
    logGoogleOAuthStage(req, diagnostics, 'completion_redirect', 'started', correlationId);
    completeGoogleResponse(res, 'success', channel, req.id, diagnostics);
  } catch (error) {
    res.clearCookie(cookieName, clearOptions);
    const correlationId = channel ?? req.id;
    logGoogleOAuthStage(req, diagnostics, stage, 'failed', correlationId, diagnosticCode(error));
    const errorCode = diagnosticCode(error);
    logger.error('GOOGLE_AUTH_FAILED', { operation: 'auth.google.callback.failed', stage, requestId: req.id, correlationId, errorCode });
    completeGoogleResponse(res, 'failure', channel, req.id, diagnostics, {
      stage,
      errorCode,
    });
  }
};

export const linkGoogle = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { frontendOrigin } = configuration();
    if (req.headers.origin !== frontendOrigin) throw new AppError('Unable to connect Google. Please try again.', 403, 'GOOGLE_ORIGIN_INVALID');
    const { password } = z.object({ password: z.string().min(1).max(128) }).parse(req.body);
    const data = readGoogleTransaction(req.cookies?.[cookieName]);
    if (!data.identity) throw new AppError('Please sign in with Google again.', 400, 'GOOGLE_STATE_INVALID');
    const result = await service.link(data.identity, password);
    res.clearCookie(cookieName, clearOptions);
    setRefreshCookie(res, result.refreshToken);
    res.json({ user: result.user, accessToken: result.accessToken });
  } catch (error) {
    if (error instanceof z.ZodError) return next(new AppError('Enter your account password.', 400, 'VALIDATION_ERROR'));
    next(error);
  }
};
