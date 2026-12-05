import { renderEmailHeader } from '../emails/brand.js';
import { EmailDeliveryStatus, EmailType } from '@prisma/client';
import { prisma } from '../lib/prisma.js';
import { brevoProvider, type BrevoProvider } from '../integrations/brevo/brevo.provider.js';
import { storeSettings } from './store-settings.service.js';
import { logger } from '../utils/logger.js';
import { resolveCustomerEmailOrigin } from '../emails/customer-origin.js';

/**
 * Task 05.2 invitation email. The link carries the token in the URL fragment, which browsers never send in requests or referrers.
 * The ledger row (email_deliveries) records the outcome only — never the link or token.
 */
const escapeHtml = (value: string) => value.replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]!);

export function invitationLink(token: string): string {
  const origin = resolveCustomerEmailOrigin();
  if (!origin) throw new Error('CUSTOMER_EMAIL_ORIGIN_UNAVAILABLE');
  return `${origin}/admin/invite#token=${encodeURIComponent(token)}`;
}

export async function sendAdminInvitationEmail(input: { to: string; token: string; inviterName: string | null; expiresAt: Date },
  provider: BrevoProvider = brevoProvider): Promise<boolean> {
  const delivery = await prisma.emailDelivery.create({ data: { type: EmailType.ADMIN_INVITATION, recipient: input.to, status: EmailDeliveryStatus.QUEUED, provider: 'BREVO' } });
  const { storeName, supportEmail } = await storeSettings.getStore();
  const brand = escapeHtml(storeName);
  const link = invitationLink(input.token);
  const inviter = input.inviterName ? escapeHtml(input.inviterName) : `An ${brand} owner`;
  const expires = input.expiresAt.toUTCString();
  const htmlContent = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>You're invited to ${brand} Admin</title></head>
<body style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;background:#f8fafc;margin:0;padding:24px;color:#0f172a">
<div style="max-width:480px;margin:0 auto;background:#fff;border:1px solid #e2e8f0;padding:32px">
${renderEmailHeader({ storeName })}
<h1 style="font-size:20px;font-weight:600;margin:0 0 12px;text-align:center">You're invited to the Admin Portal</h1>
<p style="font-size:14px;line-height:1.6;color:#475569">${inviter} invited you to join the ${brand} administration team. Create your account and set up two-step verification to get access.</p>
<p style="text-align:center;margin:24px 0"><a href="${escapeHtml(link)}" style="background:#2563eb;color:#fff;text-decoration:none;padding:12px 20px;font-weight:600;display:inline-block">Accept invitation</a></p>
<p style="font-size:13px;color:#64748b">This single-use invitation expires on ${escapeHtml(expires)}. If you were not expecting it, ignore this email.</p>
</div></body></html>`;
  const textContent = `${storeName} Admin invitation\n\n${input.inviterName ?? `An ${storeName} owner`} invited you to join the ${storeName} administration team.\nAccept: ${link}\n\nThis single-use invitation expires on ${expires}. If you were not expecting it, ignore this email.`;
  try {
    const result = await provider.sendTransactionalEmail({ to: input.to, replyTo: supportEmail ? { email: supportEmail } : undefined, subject: `You're invited to ${storeName} Admin`, htmlContent, textContent, tags: [EmailType.ADMIN_INVITATION] });
    if (result.success && result.messageId) {
      await prisma.emailDelivery.update({ where: { id: delivery.id }, data: { status: EmailDeliveryStatus.SENT, providerMessageId: result.messageId, sentAt: new Date() } });
      return true;
    }
    await prisma.emailDelivery.update({ where: { id: delivery.id }, data: { status: EmailDeliveryStatus.FAILED, failureReason: 'Email provider delivery failed', failedAt: new Date() } });
  } catch {
    await prisma.emailDelivery.update({ where: { id: delivery.id }, data: { status: EmailDeliveryStatus.FAILED, failureReason: 'Email provider delivery failed', failedAt: new Date() } })
      .catch(() => undefined);
  }
  logger.error('ADMIN_INVITATION_DELIVERY_FAILED', { deliveryId: delivery.id });
  return false;
}

export function activationLink(token: string): string {
  const origin = resolveCustomerEmailOrigin();
  if (!origin) throw new Error('CUSTOMER_EMAIL_ORIGIN_UNAVAILABLE');
  return `${origin}/admin/activate#token=${encodeURIComponent(token)}`;
}

/** Existing-administrator activation email. Same fragment-only link and ledger rules as the invitation email. */
export async function sendAdminActivationEmail(input: { to: string; token: string; ownerName: string | null; expiresAt: Date },
  provider: BrevoProvider = brevoProvider): Promise<boolean> {
  const delivery = await prisma.emailDelivery.create({ data: { type: EmailType.ADMIN_ACTIVATION, recipient: input.to, status: EmailDeliveryStatus.QUEUED, provider: 'BREVO' } });
  const { storeName, supportEmail } = await storeSettings.getStore();
  const brand = escapeHtml(storeName);
  const link = activationLink(input.token);
  const owner = input.ownerName ? escapeHtml(input.ownerName) : `An ${brand} owner`;
  const expires = input.expiresAt.toUTCString();
  const htmlContent = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>Activate your ${brand} administrator account</title></head>
<body style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;background:#f8fafc;margin:0;padding:24px;color:#0f172a">
<div style="max-width:480px;margin:0 auto;background:#fff;border:1px solid #e2e8f0;padding:32px">
${renderEmailHeader({ storeName })}
<h1 style="font-size:20px;font-weight:600;margin:0 0 12px;text-align:center">Activate your administrator account</h1>
<p style="font-size:14px;line-height:1.6;color:#475569">${owner} authorized two-step verification for your administrator account. Choose a new password and set up an authenticator app to continue. Your previous password stops working once you finish this step.</p>
<p style="text-align:center;margin:24px 0"><a href="${escapeHtml(link)}" style="background:#2563eb;color:#fff;text-decoration:none;padding:12px 20px;font-weight:600;display:inline-block">Activate account</a></p>
<p style="font-size:13px;color:#64748b">This single-use link expires on ${escapeHtml(expires)}. If you were not expecting it, ignore this email and tell an owner.</p>
</div></body></html>`;
  const textContent = `Activate your ${storeName} administrator account\n\n${input.ownerName ?? `An ${storeName} owner`} authorized two-step verification for your administrator account.\nActivate: ${link}\n\nThis single-use link expires on ${expires}. If you were not expecting it, ignore this email and tell an owner.`;
  try {
    const result = await provider.sendTransactionalEmail({ to: input.to, replyTo: supportEmail ? { email: supportEmail } : undefined, subject: `Activate your ${storeName} administrator account`, htmlContent, textContent, tags: [EmailType.ADMIN_ACTIVATION] });
    if (result.success && result.messageId) {
      await prisma.emailDelivery.update({ where: { id: delivery.id }, data: { status: EmailDeliveryStatus.SENT, providerMessageId: result.messageId, sentAt: new Date() } });
      return true;
    }
    await prisma.emailDelivery.update({ where: { id: delivery.id }, data: { status: EmailDeliveryStatus.FAILED, failureReason: 'Email provider delivery failed', failedAt: new Date() } });
  } catch {
    await prisma.emailDelivery.update({ where: { id: delivery.id }, data: { status: EmailDeliveryStatus.FAILED, failureReason: 'Email provider delivery failed', failedAt: new Date() } })
      .catch(() => undefined);
  }
  logger.error('ADMIN_ACTIVATION_DELIVERY_FAILED', { deliveryId: delivery.id });
  return false;
}

export function adminLoginLink(): string {
  const origin = resolveCustomerEmailOrigin();
  if (!origin) throw new Error('CUSTOMER_EMAIL_ORIGIN_UNAVAILABLE');
  return `${origin}/admin/login`;
}

const OWNER_NOTICES = {
  GRANTED: {
    subject: 'You are now an ElectroHub Owner', heading: 'You are now an Owner', logEvent: 'ADMIN_OWNER_GRANTED_DELIVERY_FAILED',
    message: 'You are now an Owner of ElectroHub. Sign in again using your administrator credentials and two-step verification to manage your new permissions.',
  },
  REVOKED: {
    subject: 'Your ElectroHub Owner privileges were revoked', heading: 'Owner privileges revoked', logEvent: 'ADMIN_OWNER_REVOKED_DELIVERY_FAILED',
    message: 'Your ElectroHub Owner privileges have been revoked. Your administrator account remains active, but you have been signed out of existing sessions. Sign in again with your usual credentials and two-step verification.',
  },
} as const;

/**
 * Security notice after an Owner change has committed (grant: promotion or transfer on deletion; revocation by another Owner). Carries no
 * link token or secret: the administrator signs in normally with their own password and two-step verification. Never throws; the ledger
 * row records the outcome.
 */
async function sendOwnerChangeEmail(kind: keyof typeof OWNER_NOTICES, to: string, provider: BrevoProvider): Promise<boolean> {
  const notice = OWNER_NOTICES[kind];
  let deliveryId: string | null = null;
  try {
    const delivery = await prisma.emailDelivery.create({ data: { type: EmailType.SECURITY_ALERT, recipient: to, status: EmailDeliveryStatus.QUEUED, provider: 'BREVO' } });
    deliveryId = delivery.id;
    const link = adminLoginLink();
    const footer = 'Your existing sessions were signed out. If you did not expect this change, contact another Owner immediately.';
    const htmlContent = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${escapeHtml(notice.subject)}</title></head>
<body style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;background:#f8fafc;margin:0;padding:24px;color:#0f172a">
<div style="max-width:480px;margin:0 auto;background:#fff;border:1px solid #e2e8f0;padding:32px">
${renderEmailHeader()}
<h1 style="font-size:20px;font-weight:600;margin:0 0 12px;text-align:center">${escapeHtml(notice.heading)}</h1>
<p style="font-size:14px;line-height:1.6;color:#475569">${escapeHtml(notice.message)}</p>
<p style="text-align:center;margin:24px 0"><a href="${escapeHtml(link)}" style="background:#2563eb;color:#fff;text-decoration:none;padding:12px 20px;font-weight:600;display:inline-block">Sign in to Admin</a></p>
<p style="font-size:13px;color:#64748b">${escapeHtml(footer)}</p>
</div></body></html>`;
    const textContent = `${notice.subject}\n\n${notice.message}\nSign in: ${link}\n\n${footer}`;
    const result = await provider.sendTransactionalEmail({ to, subject: notice.subject, htmlContent, textContent, tags: [EmailType.SECURITY_ALERT] });
    if (result.success && result.messageId) {
      await prisma.emailDelivery.update({ where: { id: delivery.id }, data: { status: EmailDeliveryStatus.SENT, providerMessageId: result.messageId, sentAt: new Date() } });
      return true;
    }
    await prisma.emailDelivery.update({ where: { id: delivery.id }, data: { status: EmailDeliveryStatus.FAILED, failureReason: 'Email provider delivery failed', failedAt: new Date() } });
  } catch {
    if (deliveryId) {
      await prisma.emailDelivery.update({ where: { id: deliveryId }, data: { status: EmailDeliveryStatus.FAILED, failureReason: 'Email provider delivery failed', failedAt: new Date() } })
        .catch(() => undefined);
    }
  }
  logger.error(notice.logEvent, { deliveryId });
  return false;
}

export const sendOwnerGrantedEmail = (input: { to: string }, provider: BrevoProvider = brevoProvider) => sendOwnerChangeEmail('GRANTED', input.to, provider);
export const sendOwnerRevokedEmail = (input: { to: string }, provider: BrevoProvider = brevoProvider) => sendOwnerChangeEmail('REVOKED', input.to, provider);
