import { createApp } from '../src/app.js';
import { initAuth } from '../src/config/auth.js';
import { connectDb } from '../src/config/db.js';

let cachedAppPromise = null;

async function getApp() {
  if (!cachedAppPromise) {
    cachedAppPromise = (async () => {
      const { db, client } = await connectDb();
      initAuth(db, client);
      return createApp();
    })();
  }
  return cachedAppPromise;
}

export default async function handler(req, res) {
  const app = await getApp();
  return app(req, res);
}
