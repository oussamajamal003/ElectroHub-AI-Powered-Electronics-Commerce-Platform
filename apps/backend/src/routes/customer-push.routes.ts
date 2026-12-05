import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import { z } from 'zod';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { CustomerPushService } from '../services/customer-push.service.js';
import { pushConfig } from '../services/customer-push.config.js';
import { pushDispatchAllowed } from '../services/customer-push.dispatcher.js';
import { paymentIsolation } from '../payment-isolation.js';

const router = Router(); const service = new CustomerPushService();
const prefix = '/auth/customer/push'; // Same path as the existing HttpOnly customer refresh cookie.
const ids = z.object({ bindingId: z.string().uuid(), eventId: z.string().uuid() }).strict();
function pushReadiness() {
  const config = pushConfig();
  const isolation = paymentIsolation();
  const available = config.enabled && pushDispatchAllowed({ kind: isolation.target, identity: isolation.identity });
  const configurationIssues = [...config.configurationIssues];
  if (config.enabled && process.env.npm_lifecycle_event !== 'dev' && isolation.target !== 'disposable' &&
    process.env.CUSTOMER_PUSH_APPROVED_TARGET !== isolation.identity) configurationIssues.push('CUSTOMER_PUSH_APPROVED_TARGET');
  return {
    available,
    availability: config.availability === 'disabled' ? 'disabled' as const : available ? 'ready' as const : 'misconfigured' as const,
    configurationIssues,
    publicKey: available ? config.publicKey : null,
  };
}
router.use(prefix, rateLimit({ windowMs: 60_000, limit: 30, standardHeaders: 'draft-7', legacyHeaders: false }),
  (_req, res, next) => { res.setHeader('Cache-Control', 'private, no-store'); next(); });
// Explicit same-origin boundary for cookie-authenticated background receipts and writes.
router.use(prefix, (req, res, next) => {
  if (req.method !== 'GET' && req.headers.origin !== pushConfig().origin) { res.status(403).json({ error: 'Origin not allowed.' }); return; }
  next();
});
router.post(prefix + '/receipt', async (req, res, next) => {
  try { const input = ids.safeParse(req.body); if (!input.success) { res.status(400).json({ error: 'Invalid notification.' }); return; }
    res.json({ data: await service.receipt(req.cookies?.electrohub_customer_refresh, input.data.bindingId, input.data.eventId) });
  } catch (error) { next(error); }
});
router.use(prefix, requireAuth, requireRole('CUSTOMER'));
router.get(prefix, async (req, res, next) => {
  try { const id = z.string().uuid().optional().safeParse(req.query.id);
    if (!id.success) { res.status(400).json({ error: 'Invalid device.' }); return; }
    const readiness = pushReadiness();
    const current = await service.current(req.user!.userId, req.cookies?.electrohub_customer_refresh, id.data);
    res.json({ data: { ...readiness, enabled: readiness.available && current.enabled } });
  } catch (error) { next(error); }
});
router.post(prefix, async (req, res, next) => {
  try {
    const readiness = pushReadiness();
    if (!readiness.available) {
      res.status(503).json({ error: 'Customer push is not available.', configurationIssues: readiness.configurationIssues });
      return;
    }
    res.status(201).json({ data: await service.register(req.user!.userId, req.cookies?.electrohub_customer_refresh, req.body) });
  }
  catch (error) { next(error); }
});
router.delete(prefix + '/:id', async (req, res, next) => {
  try { const id = z.string().uuid().safeParse(req.params.id); if (!id.success) { res.status(400).json({ error: 'Invalid device.' }); return; }
    await service.revoke(req.user!.userId, req.cookies?.electrohub_customer_refresh, id.data); res.status(204).end();
  } catch (error) { next(error); }
});
export default router;
