import { initAuth } from './config/auth.js';
import { connectDb } from './config/db.js';
import { env } from './config/env.js';
import { createApp } from './app.js';

async function bootstrap() {
  try {
    const { db, client } = await connectDb();
    initAuth(db, client);
    const app = createApp();

    app.listen(env.port, () => {
      console.log(`[CareSync API] Running on ${env.serverUrl} (${env.nodeEnv})`);
      console.log(`[CareSync API] MongoDB connected: ${env.mongodbDbName}`);
    });
  } catch (error) {
    console.error('[CareSync API] Startup failed:', error);
    process.exit(1);
  }
}

bootstrap();
