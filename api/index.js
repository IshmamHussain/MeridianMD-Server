import { createApp } from '../src/app.js';
import { initAuth } from '../src/config/auth.js';
import { connectDb } from '../src/config/db.js';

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
    console.error('[MeridianMD Serverless Bootstrap Error]', err);
    if (!res.headersSent) {
      res.status(500).json({
        success: false,
        code: 'BOOTSTRAP_ERROR',
        message: err?.message || 'Server initialization failed.',
      });
    }
  }
}
