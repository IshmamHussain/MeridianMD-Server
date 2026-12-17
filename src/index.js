import { createApp } from './app.js';
import { initAuth } from './config/auth.js';
import { connectDb } from './config/db.js';
import { env } from './config/env.js';

let cachedApp = null;
let initPromise = null;

async function getApp() {
  if (cachedApp) return cachedApp;
  if (!initPromise) {
    initPromise = (async () => {
      const { db, client } = await connectDb();
      initAuth(db, client);
      cachedApp = createApp();
      return cachedApp;
    })().catch((err) => {
      initPromise = null;
      cachedApp = null;
      throw err;
    });
  }
  return initPromise;
}

export default async function handler(req, res) {
  try {
    const app = await getApp();
    return await new Promise((resolve, reject) => {
      res.once('finish', resolve);
      res.once('close', resolve);
      app(req, res, (err) => {
        if (err) reject(err);
        else resolve();
      });
    });
  } catch (err) {
    console.error('[MeridianMD Serverless Error]', err);
    if (!res.headersSent) {
      res.status(500).json({
        success: false,
        code: 'BOOTSTRAP_ERROR',
        message: err?.message || 'Server initialization failed.',
      });
    }
  }
}

// Start standalone HTTP listener locally or on Render (never inside Vercel serverless)
if (!process.env.VERCEL) {
  getApp()
    .then((app) => {
      app.listen(env.port, () => {
        console.log(`[MeridianMD API] Running on ${env.serverUrl} (${env.nodeEnv})`);
        console.log(`[MeridianMD API] MongoDB connected: ${env.mongodbDbName}`);
      });
    })
    .catch((error) => {
      console.error('[MeridianMD API] Startup failed:', error);
      process.exit(1);
    });
}
