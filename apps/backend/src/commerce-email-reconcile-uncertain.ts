import { randomUUID } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { env } from './config/env.js';
import { prisma } from './lib/prisma.js';
import { resolveDatabaseTargets } from './lib/database-target.js';
import { resolvePaymentIsolation } from './payment-isolation.js';
import { commerceEmailConfig, dispatchPermission } from './services/commerce-email.config.js';
import { findBrevoDeliveredEmailEvidence, reconcileDeliveredUncertainEmail, type BrevoTransactionalEvent } from './services/commerce-email-reconciliation.js';
import { logSafely, flushLogsWithDeadline } from './utils/logger.js';

const correlationId = randomUUID();
const outboxId = process.argv.find(argument => argument.startsWith('--outbox-id='))?.slice('--outbox-id='.length) ?? '';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

async function main() {
  try {
    if (env.NODE_ENV !== 'production' || !UUID.test(outboxId) || !env.BREVO_API_KEY) throw new Error('RECONCILIATION_CONFIGURATION_INVALID');
    const database = resolveDatabaseTargets(process.env);
    const isolation = resolvePaymentIsolation();
    const config = commerceEmailConfig();
    const permission = dispatchPermission(config, { kind: isolation.target, identity: isolation.identity });
    if (database.runtime.category !== 'production' || !permission.allowed) throw new Error('RECONCILIATION_TARGET_NOT_APPROVED');

    const rows = await prisma.$queryRaw<{ id: string; recipient: string; type: string; state: string; providerMessageId: string | null;
      attemptOutcome: string | null; attemptStartedAt: Date | null }[]>(Prisma.sql`
      SELECT o."id", o."recipient", o."type"::text AS type, o."dispatchState"::text AS state, o."providerMessageId",
        a."outcome"::text AS "attemptOutcome", a."startedAt" AS "attemptStartedAt"
      FROM "commerce_email_outbox" o LEFT JOIN LATERAL (
        SELECT "outcome", "startedAt" FROM "commerce_email_attempts" WHERE "outboxId" = o."id" ORDER BY "attemptNumber" DESC LIMIT 1
      ) a ON TRUE WHERE o."id" = ${outboxId}::uuid`);
    const row = rows[0];
    if (!row || !row.recipient || row.state !== 'UNCERTAIN' || row.providerMessageId || row.attemptOutcome !== 'UNCERTAIN' || !row.attemptStartedAt) {
      throw new Error('RECONCILIATION_ROW_NOT_ELIGIBLE');
    }

    const query = new URLSearchParams({ days: '2', email: row.recipient, limit: '2500', sort: 'desc' });
    const response = await fetch(`https://api.brevo.com/v3/smtp/statistics/events?${query.toString()}`, {
      headers: { accept: 'application/json', 'api-key': env.BREVO_API_KEY }, signal: AbortSignal.timeout(config.providerTimeoutMs),
    });
    if (!response.ok) throw new Error(`BREVO_EVENT_LOOKUP_${response.status}`);
    const body = await response.json() as { events?: BrevoTransactionalEvent[] };
    const evidence = findBrevoDeliveredEmailEvidence({ events: body.events ?? [], recipient: row.recipient, type: row.type, attemptStartedAt: row.attemptStartedAt });
    if (!evidence) throw new Error('BREVO_DELIVERY_EVIDENCE_NOT_UNAMBIGUOUS');
    const result = await reconcileDeliveredUncertainEmail(prisma, row.id, evidence);
    logSafely('info', 'Uncertain commerce email reconciled from matching Brevo delivery evidence.', {
      event: 'email_provider_reconciled', operation: 'email.provider_reconciled', correlationId, outboxId: row.id,
      type: row.type, result, providerMessageId: evidence.providerMessageId, deliveredAt: evidence.deliveredAt.toISOString(),
    });
  } finally {
    await prisma.$disconnect();
    if (!await flushLogsWithDeadline()) process.exit(1);
  }
}

void main().catch(error => {
  logSafely('error', 'Commerce email reconciliation refused or failed.', { event: 'email_reconciliation_failed', correlationId,
    errorCode: error instanceof Error ? error.message : 'UNKNOWN' });
  process.exitCode = 1;
});
