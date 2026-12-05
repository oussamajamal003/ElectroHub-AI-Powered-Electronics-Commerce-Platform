export type GoogleOAuthStatus = 'success' | 'failure' | 'cancelled' | 'linking_required';
export type GoogleOAuthTransport = 'postMessage' | 'BroadcastChannel';
export type GoogleOAuthBackendStage =
  | 'authorization_start' | 'transaction_cookie_validation' | 'state_validation' | 'provider_error_handling'
  | 'authorization_code_validation' | 'provider_code_exchange_and_identity_validation'
  | 'account_deletion_identity_validation' | 'account_lookup_and_session_creation'
  | 'refresh_cookie_issuance' | 'completion_cookie_validation';

export interface GoogleOAuthDiagnosticFields {
  status?: GoogleOAuthStatus;
  transport?: GoogleOAuthTransport;
  reason?: 'popup_blocked' | 'popup_closed' | 'timeout' | 'origin_mismatch' | 'source_mismatch' | 'correlation_mismatch' | 'invalid_status' | 'missing_correlation_id';
  httpStatus?: number;
  requestId?: string;
  errorCode?: string;
  backendStage?: GoogleOAuthBackendStage;
  errorCategory?: 'http' | 'network_or_client' | 'unexpected_response';
}

const SAFE_REQUEST_ID = /^[A-Za-z0-9_-]{1,100}$/;
const SAFE_ERROR_CODE = /^[A-Z0-9_]{1,80}$/;
const SAFE_BACKEND_STAGES = new Set<GoogleOAuthBackendStage>([
  'authorization_start', 'transaction_cookie_validation', 'state_validation', 'provider_error_handling',
  'authorization_code_validation', 'provider_code_exchange_and_identity_validation',
  'account_deletion_identity_validation', 'account_lookup_and_session_creation',
  'refresh_cookie_issuance', 'completion_cookie_validation',
]);

/** Diagnostics are deliberately opt-in for one browser session started with `?oauthDiagnostics=1`. */
export function googleOAuthDiagnosticsEnabled(): boolean {
  return typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('oauthDiagnostics') === '1';
}

/** Emit only an opaque attempt ID, a fixed stage name, and allowlisted status/error metadata. */
export function logGoogleOAuthStage(correlationId: string, stage: string, fields: GoogleOAuthDiagnosticFields = {}): void {
  if (!googleOAuthDiagnosticsEnabled() || !/^[0-9a-f-]{36}$/i.test(correlationId)) return;

  const safeFields: GoogleOAuthDiagnosticFields = {};
  if (fields.status && ['success', 'failure', 'cancelled', 'linking_required'].includes(fields.status)) safeFields.status = fields.status;
  if (fields.transport && ['postMessage', 'BroadcastChannel'].includes(fields.transport)) safeFields.transport = fields.transport;
  if (fields.reason && ['popup_blocked', 'popup_closed', 'timeout', 'origin_mismatch', 'source_mismatch', 'correlation_mismatch', 'invalid_status', 'missing_correlation_id'].includes(fields.reason)) safeFields.reason = fields.reason;
  if (Number.isInteger(fields.httpStatus) && fields.httpStatus! >= 0 && fields.httpStatus! <= 599) safeFields.httpStatus = fields.httpStatus;
  if (fields.requestId && SAFE_REQUEST_ID.test(fields.requestId)) safeFields.requestId = fields.requestId;
  if (fields.errorCode && SAFE_ERROR_CODE.test(fields.errorCode)) safeFields.errorCode = fields.errorCode;
  if (fields.backendStage && SAFE_BACKEND_STAGES.has(fields.backendStage)) safeFields.backendStage = fields.backendStage;
  if (fields.errorCategory && ['http', 'network_or_client', 'unexpected_response'].includes(fields.errorCategory)) safeFields.errorCategory = fields.errorCategory;

  console.info('[ElectroHub OAuth]', { timestamp: new Date().toISOString(), correlationId, stage, ...safeFields });
}
