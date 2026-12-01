import app from './src/app.js';
import { env } from './src/config/env.js';

app.listen(env.port, () => {
  console.log(`IntentFlow backend running in ${env.nodeEnv} mode on http://localhost:${env.port}`);
});
