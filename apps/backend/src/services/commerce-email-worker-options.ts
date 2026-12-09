const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const MAX_SCOPED_ORDERS = 20;

export interface CommerceEmailWorkerOptions {
  once: boolean;
  emailOnly: boolean;
  orderIds: readonly string[];
}

/** Parse the narrow one-shot scope used for reviewed production outbox dispatches. */
export function parseCommerceEmailWorkerOptions(args: readonly string[]): CommerceEmailWorkerOptions {
  const once = args.includes('--once');
  const emailOnly = args.includes('--email-only');
  const scopeArgs = args.filter(argument => argument.startsWith('--order-ids='));
  if (scopeArgs.length > 1) throw new Error('Commerce email worker accepts one --order-ids argument.');

  const orderIds = scopeArgs.length
    ? [...new Set(scopeArgs[0]!.slice('--order-ids='.length).split(',').map(id => id.trim().toLowerCase()).filter(Boolean))]
    : [];
  if (scopeArgs.length && (!orderIds.length || orderIds.some(id => !UUID.test(id)) || orderIds.length > MAX_SCOPED_ORDERS)) {
    throw new Error('Commerce email worker order scope is invalid.');
  }
  if (orderIds.length && (!once || !emailOnly)) {
    throw new Error('A scoped commerce email dispatch requires both --once and --email-only.');
  }
  return { once, emailOnly, orderIds };
}
