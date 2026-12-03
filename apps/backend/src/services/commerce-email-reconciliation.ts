import { Prisma, type PrismaClient } from '@prisma/client';
import { DB_NOW } from './commerce-email.producer.js';

export interface BrevoTransactionalEvent {
  event?: unknown;
  date?: unknown;
  email?: unknown;
  messageId?: unknown;
  tag?: unknown;
}

export interface DeliveredEmailEvidence {
  providerMessageId: string;
  requestedAt: Date;
  deliveredAt: Date;
}

const ACCEPTANCE_WINDOW_MS = 2 * 60_000;
const MAX_DELIVERY_LAG_MS = 10 * 60_000;
const EARLY_CLOCK_SKEW_MS = 5_000;
const FAILURES = new Set(['hardBounces', 'invalid', 'blocked', 'spam', 'error']);

/** Find one unambiguous delivered event for an outbox attempt; repeated recipient sends cannot be confused by time alone. */
export function findBrevoDeliveredEmailEvidence(input: {
  events: readonly BrevoTransactionalEvent[];
  recipient: string;
  type: string;
  attemptStartedAt: Date;
}): DeliveredEmailEvidence | null {
  const start = input.attemptStartedAt.getTime();
  const expectedRecipient = input.recipient.trim().toLowerCase();
  const expectedTag = input.type.toLowerCase();
  const byMessage = new Map<string, { requestedAt?: Date; deliveredAt?: Date; failed: boolean }>();
  for (const event of input.events) {
    const messageId = typeof event.messageId === 'string' ? event.messageId : '';
    const date = typeof event.date === 'string' ? new Date(event.date) : null;
    if (!messageId || !date || !Number.isFinite(date.getTime()) || String(event.email ?? '').trim().toLowerCase() !== expectedRecipient ||
      !String(event.tag ?? '').toLowerCase().includes(expectedTag)) continue;
    const time = date.getTime();
    if (time < start - EARLY_CLOCK_SKEW_MS || time > start + ACCEPTANCE_WINDOW_MS + MAX_DELIVERY_LAG_MS) continue;
    const group = byMessage.get(messageId) ?? { failed: false };
    if (event.event === 'requests' && time <= start + ACCEPTANCE_WINDOW_MS) group.requestedAt = date;
    if (event.event === 'delivered') group.deliveredAt = date;
    if (typeof event.event === 'string' && FAILURES.has(event.event)) group.failed = true;
    byMessage.set(messageId, group);
  }
  const matches = [...byMessage.entries()].filter(([, group]) => group.requestedAt && group.deliveredAt && !group.failed &&
    group.deliveredAt.getTime() >= group.requestedAt.getTime() &&
    group.deliveredAt.getTime() - group.requestedAt.getTime() <= MAX_DELIVERY_LAG_MS);
  if (matches.length !== 1) return null;
  const [providerMessageId, group] = matches[0]!;
  return { providerMessageId, requestedAt: group.requestedAt!, deliveredAt: group.deliveredAt! };
}

/** Promote only an expired, already-uncertain outbox attempt after Brevo confirms that exact message was delivered. */
export async function reconcileDeliveredUncertainEmail(
  db: Pick<PrismaClient, '$transaction'>,
  outboxId: string,
  evidence: DeliveredEmailEvidence,
): Promise<'RECONCILED' | 'ALREADY_RECONCILED'> {
  if (!/^[0-9a-f-]{36}$/i.test(outboxId) || evidence.providerMessageId.length < 3 || evidence.providerMessageId.length > 255 ||
    /[\r\n\0]/.test(evidence.providerMessageId) || !Number.isFinite(evidence.requestedAt.getTime()) || !Number.isFinite(evidence.deliveredAt.getTime())) {
    throw new Error('EMAIL_RECONCILIATION_INPUT_INVALID');
  }
  return db.$transaction(async tx => {
    const rows = await tx.$queryRaw<{ state: string; providerMessageId: string | null; acceptedAt: Date | null; leaseToken: string | null;
      leaseUntil: Date | null; attemptCount: number; deliveryState: string }[]>(Prisma.sql`
      SELECT "dispatchState"::text AS state, "providerMessageId", "acceptedAt", "leaseToken"::text AS "leaseToken", "leaseUntil",
        "attemptCount", "deliveryState"::text AS "deliveryState"
      FROM "commerce_email_outbox" WHERE "id" = ${outboxId}::uuid FOR UPDATE`);
    const row = rows[0];
    if (!row) throw new Error('EMAIL_RECONCILIATION_OUTBOX_NOT_FOUND');
    if (row.state === 'ACCEPTED' && row.providerMessageId === evidence.providerMessageId && row.deliveryState === 'DELIVERED') return 'ALREADY_RECONCILED';
    if (row.state !== 'UNCERTAIN' || row.providerMessageId !== null || row.acceptedAt !== null || row.deliveryState !== 'UNKNOWN' ||
      row.leaseToken !== null || (row.leaseUntil && row.leaseUntil.getTime() > Date.now())) {
      throw new Error('EMAIL_RECONCILIATION_OUTBOX_STATE_CONFLICT');
    }
    const attempts = await tx.$queryRaw<{ id: string; attemptNumber: number; outcome: string; startedAt: Date; providerMessageId: string | null }[]>(Prisma.sql`
      SELECT "id", "attemptNumber", "outcome"::text AS outcome, "startedAt", "providerMessageId"
      FROM "commerce_email_attempts" WHERE "outboxId" = ${outboxId}::uuid ORDER BY "attemptNumber" DESC LIMIT 1 FOR UPDATE`);
    const attempt = attempts[0];
    if (!attempt || attempt.outcome !== 'UNCERTAIN' || attempt.providerMessageId !== null || attempt.attemptNumber !== row.attemptCount ||
      evidence.requestedAt.getTime() < attempt.startedAt.getTime() - EARLY_CLOCK_SKEW_MS ||
      evidence.requestedAt.getTime() > attempt.startedAt.getTime() + ACCEPTANCE_WINDOW_MS ||
      evidence.deliveredAt.getTime() < evidence.requestedAt.getTime() || evidence.deliveredAt.getTime() > Date.now() + 60_000 ||
      evidence.deliveredAt.getTime() - evidence.requestedAt.getTime() > MAX_DELIVERY_LAG_MS) {
      throw new Error('EMAIL_RECONCILIATION_EVIDENCE_MISMATCH');
    }
    const duplicate = await tx.$queryRaw<{ exists: boolean }[]>(Prisma.sql`
      SELECT EXISTS (SELECT 1 FROM "commerce_email_outbox" WHERE "providerMessageId" = ${evidence.providerMessageId}
        AND "id" <> ${outboxId}::uuid) AS exists`);
    if (duplicate[0]?.exists) throw new Error('EMAIL_RECONCILIATION_PROVIDER_ID_CONFLICT');
    const changed = await tx.$executeRaw(Prisma.sql`
      UPDATE "commerce_email_outbox" SET "dispatchState" = 'ACCEPTED', "deliveryState" = 'DELIVERED', "provider" = 'BREVO',
        "providerMessageId" = ${evidence.providerMessageId}, "acceptedAt" = ${evidence.requestedAt}, "deliveredAt" = ${evidence.deliveredAt},
        "lastErrorCode" = NULL, "leaseToken" = NULL, "leaseUntil" = NULL, "updatedAt" = ${DB_NOW}
      WHERE "id" = ${outboxId}::uuid AND "dispatchState" = 'UNCERTAIN' AND "providerMessageId" IS NULL AND "acceptedAt" IS NULL
        AND "deliveryState" = 'UNKNOWN' AND "leaseToken" IS NULL AND "attemptCount" = ${attempt.attemptNumber}`);
    if (changed !== 1) throw new Error('EMAIL_RECONCILIATION_CONCURRENT_CHANGE');
    return 'RECONCILED';
  });
}
