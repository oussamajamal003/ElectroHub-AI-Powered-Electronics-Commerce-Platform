import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import { existsSync } from 'node:fs';
import path from 'node:path';
import cookieParser from 'cookie-parser';
import swaggerUi from 'swagger-ui-express';
import { swaggerSpec } from './docs/swagger/index.js';
import { requestLogger } from './middleware/requestLogger.js';
import { errorHandler } from './middleware/errorHandler.js';
import { requestId } from './middleware/requestId.js';
import { notFoundHandler } from './middleware/notFoundHandler.js';
import routes from './routes/index.js';
import healthRoutes from './routes/health.routes.js';
import { env } from './config/env.js';
import stripeWebhookRoutes from './routes/stripe-webhook.routes.js';

/**
 * Express application.
 *
 * Middleware order:
 * 1. Request ID
 * 2. Request logging and correlation context
 * 3. Helmet (security headers)
 * 4. CORS
 * 5. Exact-byte signed Stripe webhook
 * 6. JSON body parsing
 * 7. Cookie parsing
 * 8. Routes
 * 9. Swagger UI
 * 10. Not Found handler
 * 11. Error handler (must be last)
 */
const app = express();

// Trust reverse proxy (e.g. Nginx) to ensure correct client IP for rate limiting
app.set('trust proxy', 1);

// Request ID (should be very first to track everything)
app.use(requestId);
app.use(requestLogger);

// Security headers
app.use(helmet());

// CORS — exact frontend origins only. Preview origins must be explicitly enumerated; wildcard Vercel origins are not allowed.
const corsOrigins = [
  process.env.FRONTEND_URL || 'http://localhost:3000',
  ...(process.env.CORS_ALLOWED_ORIGINS || '').split(',').map((origin) => origin.trim()).filter(Boolean),
];
export const corsOrigin = [...new Set(corsOrigins)];
app.use(
  cors({
    origin: corsOrigin,
    credentials: true,
  })
);

// Signed Stripe ingress receives exact bytes before JSON parsing.
app.use(stripeWebhookRoutes);

// JSON body parsing with strict size limit
app.use(express.json({ limit: '10kb' }));

// URL-encoded body parsing with strict size limit
app.use(express.urlencoded({ extended: true, limit: '10kb' }));

// Cookie parsing
app.use(cookieParser());

// API routes
if (env.NODE_ENV === 'test') {
  app.use('/api', (req, _res, next) => {
    if (req.method === 'POST' && req.path === '/auth/register' && req.get('x-e2e-inject-failure') === 'unexpected-auth-failure') {
      next(new Error('Injected Prisma/TLS failure at C:\\private\\backend\\auth.repository.ts; DATABASE_URL must remain secret'));
      return;
    }
    next();
  });
}

// Root-level health probes (e.g. Render healthCheckPath: /health/ready) before /api and notFoundHandler.
app.use(healthRoutes);
app.use('/api', routes);

// Swagger UI
app.use('/api/docs', swaggerUi.serve, swaggerUi.setup(swaggerSpec));

// Swagger JSON endpoint
app.get('/api/openapi.json', (_req, res) => {
  res.json(swaggerSpec);
});

// Production single-origin frontend. API and Socket.IO routes remain owned by Express.
if (env.NODE_ENV === 'production') {
  const frontendDist = [
    path.resolve(__dirname, '../../frontend/dist'),
    path.resolve(process.cwd(), 'apps/frontend/dist'),
    path.resolve(process.cwd(), '../frontend/dist'),
  ].find((candidate) => existsSync(candidate));

  if (frontendDist) {
    app.use(express.static(frontendDist, { index: false, fallthrough: true }));
    app.get('*', (req, res, next) => {
      if (req.path === '/api' || req.path.startsWith('/api/') || req.path === '/socket.io' || req.path.startsWith('/socket.io/') || req.path.startsWith('/assets/')) {
        next();
        return;
      }
      res.sendFile(path.join(frontendDist, 'index.html'));
    });
  }
}

// 404 Not Found handler
app.use(notFoundHandler);

// Global error handler (must be registered last)
app.use(errorHandler);

export default app;
