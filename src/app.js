import { toNodeHandler } from 'better-auth/node';
import compression from 'compression';
import cors from 'cors';
import express from 'express';
import helmet from 'helmet';
import { getAuth } from './config/auth.js';
import { env } from './config/env.js';
import { errorHandler, notFoundHandler } from './middleware/errorHandler.js';
import { createRateLimiter } from './middleware/rateLimit.js';
import { noStoreCache } from './utils/cache.js';
import adminRoutes from './routes/admin.routes.js';
import aiRoutes from './routes/ai.routes.js';
import analyticsRoutes from './routes/analytics.routes.js';
import appointmentsRoutes from './routes/appointments.routes.js';
import authTokenRoutes from './routes/authToken.routes.js';
import contactRoutes from './routes/contact.routes.js';
import doctorsRoutes from './routes/doctors.routes.js';
import paymentsRoutes, { stripeWebhookHandler } from './routes/payments.routes.js';
import profileRoutes from './routes/profile.routes.js';
import slotsRoutes from './routes/slots.routes.js';
import uploadRoutes from './routes/upload.routes.js';
import { passwordPolicySchema } from './utils/validators.js';

export function createApp() {
  const app = express();
  app.set('trust proxy', 1);

  // Performance: gzip/brotli compression for all API responses
  app.use(compression());

  app.use(
    helmet({
      crossOriginResourcePolicy: { policy: 'cross-origin' },
    })
  );

  app.use(
    cors({
      origin(origin, callback) {
        if (!origin) return callback(null, true);
        const normalized = origin.replace(/\/+$/, '');
        if (env.trustedOrigins.includes(normalized) || normalized.endsWith('.vercel.app')) {
          return callback(null, true);
        }
        return callback(new Error(`CORS blocked for origin: ${origin}`));
      },
      credentials: true,
      methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
      allowedHeaders: ['Content-Type', 'Authorization'],
    })
  );

  // Enforce CareSync password policy (min 6 chars, 1 uppercase, 1 lowercase) before BetterAuth handles email sign-up
  app.post('/api/auth/sign-up/email', express.json({ limit: '100kb' }), (req, res, next) => {
    const check = passwordPolicySchema.safeParse(req.body?.password);
    if (!check.success) {
      return res.status(400).json({
        success: false,
        code: 'WEAK_PASSWORD',
        message: check.error.issues[0]?.message || 'Password does not meet security requirements.',
      });
    }
    return next();
  });

  // Mount BetterAuth before global express.json() so it handles its own stream cleanly
  const authHandler = toNodeHandler(getAuth());
  app.all('/api/auth/{*splat}', (req, res, next) => {
    // Re-serialize body only if pre-validated by our sign-up password middleware
    if (req.method === 'POST' && req.path === '/api/auth/sign-up/email' && req.body && !req.readableEnded) {
      return authHandler(req, res);
    }
    if (req.method === 'POST' && req.path === '/api/auth/sign-up/email' && req.body) {
      const auth = getAuth();
      const url = `${env.betterAuthUrl}${req.originalUrl}`;
      const headers = new Headers();
      for (const [k, v] of Object.entries(req.headers)) {
        if (typeof v === 'string') headers.set(k, v);
        else if (Array.isArray(v)) headers.set(k, v.join(', '));
      }
      headers.delete('content-length');
      const webReq = new Request(url, {
        method: 'POST',
        headers,
        body: JSON.stringify(req.body),
      });
      return auth
        .handler(webReq)
        .then(async (webRes) => {
          res.status(webRes.status);
          const setCookies = webRes.headers.getSetCookie?.() || [];
          if (setCookies.length) {
            res.setHeader('set-cookie', setCookies);
          }
          webRes.headers.forEach((value, key) => {
            if (key.toLowerCase() !== 'set-cookie') {
              res.setHeader(key, value);
            }
          });
          const buf = Buffer.from(await webRes.arrayBuffer());
          res.send(buf);
        })
        .catch(next);
    }
    return authHandler(req, res);
  });

  // Stripe Webhook must read raw Buffer before global express.json()
  app.post('/api/payments/stripe/webhook', express.raw({ type: 'application/json' }), stripeWebhookHandler);

  app.use(express.json({ limit: '1mb' }));
  app.use(express.urlencoded({ extended: true, limit: '1mb' }));

  app.use('/api', createRateLimiter({ windowMs: 60_000, max: 300, keyPrefix: 'api' }));

  app.get('/health', (_req, res) => {
    res.json({
      success: true,
      service: 'MeridianMD API',
      status: 'healthy',
      timestamp: new Date().toISOString(),
    });
  });

  app.get('/', (_req, res) => {
    res.json({
      success: true,
      name: 'MeridianMD — Telehealth & Specialist Care Booking API',
      version: '1.0.0',
      docs: '/health',
    });
  });

  app.use('/api/auth-token', noStoreCache, authTokenRoutes);
  app.use('/api/doctors', doctorsRoutes);
  app.use('/api/slots', slotsRoutes);
  app.use('/api/appointments', noStoreCache, appointmentsRoutes);
  app.use('/api/payments', noStoreCache, paymentsRoutes);
  app.use('/api/ai', noStoreCache, aiRoutes);
  app.use('/api/analytics', analyticsRoutes);
  app.use('/api/admin', noStoreCache, adminRoutes);
  app.use('/api/profile', noStoreCache, profileRoutes);
  app.use('/api/upload', noStoreCache, uploadRoutes);
  app.use('/api/contact', contactRoutes);

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
