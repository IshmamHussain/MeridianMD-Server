import 'dotenv/config';

const nodeEnv = process.env.NODE_ENV || 'development';
const isProd = nodeEnv === 'production';

function splitCsv(value, fallback = []) {
  if (!value || typeof value !== 'string') return fallback;
  return value
    .split(',')
    .map((item) => item.trim().replace(/\/+$/, ''))
    .filter(Boolean);
}

const serverUrl = (process.env.SERVER_URL || `http://localhost:${process.env.PORT || 5000}`).replace(/\/+$/, '');
const clientUrl = (process.env.CLIENT_URL || 'http://localhost:3000').replace(/\/+$/, '');
const betterAuthUrl = (process.env.BETTER_AUTH_URL || serverUrl).replace(/\/+$/, '');

const trustedOrigins = Array.from(
  new Set([
    clientUrl,
    ...splitCsv(process.env.TRUSTED_ORIGINS, ['http://localhost:3000', 'http://127.0.0.1:3000']),
  ])
);

export const env = {
  port: Number(process.env.PORT) || 5000,
  nodeEnv,
  isProd,
  mongodbUri: process.env.MONGODB_URI || '',
  mongodbDbName: process.env.MONGODB_DB_NAME || 'meridianmd',
  serverUrl,
  clientUrl,
  betterAuthUrl,
  trustedOrigins,
  betterAuthSecret: process.env.BETTER_AUTH_SECRET || 'dev-caresync-better-auth-secret-change-me',
  jwtSecret: process.env.JWT_SECRET || 'dev-caresync-jwt-secret-change-me',
  googleClientId: process.env.GOOGLE_CLIENT_ID || '',
  googleClientSecret: process.env.GOOGLE_CLIENT_SECRET || '',
  imgbbApiKey: process.env.IMGBB_API_KEY || '',
  geminiApiKey: process.env.GEMINI_API_KEY || '',
  geminiModel: process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite',
  sslStoreId: (process.env.SSLCOMMERZ_STORE_ID || '').trim(),
  sslStorePasswd: (process.env.SSLCOMMERZ_STORE_PASSWD || '').trim(),
  sslIsLive: process.env.SSLCOMMERZ_IS_LIVE === 'true',
  stripeSecretKey: (process.env.STRIPE_SECRET_KEY || '').trim(),
  stripeWebhookSecret: (process.env.STRIPE_WEBHOOK_SECRET || '').trim(),
  seedAdminName: process.env.SEED_ADMIN_NAME || 'Dr. Ishmam Admin',
  seedAdminEmail: process.env.SEED_ADMIN_EMAIL || 'admin@caresync.com',
  seedAdminPassword: process.env.SEED_ADMIN_PASSWORD || 'Admin@1234',
};
