import app from './src/app.js';
import { env } from './src/config/env.js';
import { connectDB } from './src/config/db.js';

async function startServer() {
  try {
    await connectDB();

    app.listen(env.port, () => {
      console.log(`IntentFlow backend running in ${env.nodeEnv} mode on http://localhost:${env.port}`);
    });
  } catch (error) {
    console.error('Failed to start IntentFlow backend:', error.message);
    process.exit(1);
  }
}

startServer();
